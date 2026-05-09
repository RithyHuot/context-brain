import { z } from 'zod';
import { logger } from '../lib/logger.js';
import { getDb } from '../db/index.js';
import { getRedis } from '../lib/redis.js';
import { AppError } from '../lib/errors.js';
import { loadConfig, chunkingConfig as chunkingDefaults } from '../config.js';
import { transitionDocumentStatus } from '../documents/document-status.js';
import { shouldSkipDocument } from './incremental-indexing.js';
import { chunkDocument, selectStrategy } from '../ingestion/chunking/index.js';
import { ChunkSummarizer } from '../summarization/chunk-summarizer.js';
import { EmbeddingProvider } from '../embedding/embedding-provider.js';
import { insertDocumentChunks, type DocumentChunkInsert } from '../db/pgvector-operations.js';

export interface EmbedJobData {
  documentId: string;
  collectionId: string;
}

const embedJobDataSchema = z.object({
  documentId: z.string().uuid(),
  collectionId: z.string().uuid(),
});

const chunkingConfigSchema = z.object({
  strategy: z.enum(['recursive', 'paragraph', 'markdown', 'code']),
  maxChunkSize: z.number().int().positive().max(100_000),
  overlap: z.number().int().nonnegative(),
  summarizeChunks: z.boolean(),
  codeMaxChars: z.number().int().positive().max(100_000).optional(),
});

export async function processEmbedJob(data: EmbedJobData): Promise<void> {
  const parseResult = embedJobDataSchema.safeParse(data);
  if (!parseResult.success) {
    throw AppError.validation('Invalid embed job payload', parseResult.error.issues);
  }
  const { documentId, collectionId } = parseResult.data;
  const log = logger.child({ documentId, collectionId });

  // 1. Load document and collection
  const db = getDb();
  const document = await db.query.documents.findFirst({
    where: (docs, { eq }) => eq(docs.id, documentId),
  });

  if (!document) {
    throw AppError.notFound('Document', documentId);
  }

  const collection = await db.query.collections.findFirst({
    where: (cols, { eq }) => eq(cols.id, collectionId),
  });

  if (!collection) {
    throw AppError.notFound('Collection', collectionId);
  }

  // 2. Skip already-indexed documents
  if (shouldSkipDocument(document)) {
    log.debug('Document already indexed, skipping');
    return;
  }

  // 3. Transition to processing
  const fromStatus = document.status as 'unprocessed' | 'error';
  await transitionDocumentStatus({
    documentId,
    from: fromStatus,
    to: 'processing',
  });

  try {
    // 4. Chunk the document
    const chunkingConfigParse = chunkingConfigSchema.safeParse(collection.chunkingConfig);
    if (!chunkingConfigParse.success) {
      throw AppError.validation('Invalid collection chunkingConfig', chunkingConfigParse.error.issues);
    }
    const chunkingConfig = chunkingConfigParse.data;

    // Route per file based on extension. The detected strategy/language is
    // authoritative — this is the only place that knows what kind of file
    // each document actually is. Collection-level `chunkingConfig.strategy`
    // is kept as a fallback for files selectStrategy can't classify.
    const detected = selectStrategy(document.name);
    const strategy = detected.language ? detected.strategy : chunkingConfig.strategy;
    const language = detected.language ?? undefined;

    const chunks = await chunkDocument(document.content ?? '', {
      strategy,
      language,
      maxChunkSize: chunkingConfig.maxChunkSize,
      overlap: chunkingConfig.overlap,
      codeMaxChars: chunkingConfig.codeMaxChars ?? chunkingDefaults.codeMaxChars,
    });

    log.debug({ chunkCount: chunks.length, strategy, language }, 'Document chunked');

    // 5. Optionally summarize chunks
    const ollamaBaseUrl = loadConfig().OLLAMA_URL;
    let textsToEmbed: string[];

    if (chunkingConfig.summarizeChunks) {
      const summarizer = new ChunkSummarizer({ ollamaBaseUrl });
      textsToEmbed = await summarizer.summarizeBatch(
        chunks.map((c) => c.text),
      );
      log.debug('Chunks summarized');
    } else {
      textsToEmbed = chunks.map((c) => c.text);
    }

    // 6. Generate embeddings
    const embeddingProvider = new EmbeddingProvider({
      ollamaBaseUrl,
      model: collection.embeddingModel,
      dimensions: collection.embeddingDimensions,
    });

    try {
      const embedResult = await embeddingProvider.embed(textsToEmbed);

      log.debug(
        { provider: embedResult.provider, dimensions: embedResult.dimensions },
        'Embeddings generated',
      );

      // 7. Insert chunks + embeddings into pgvector
      const chunkInserts: DocumentChunkInsert[] = chunks.map((chunk, i) => ({
        documentId,
        collectionId,
        content: textsToEmbed[i],
        chunkIndex: i,
        tokenCount: undefined, // Chunk type doesn't have tokenCount
        embedding: embedResult.embeddings[i],
        metadata: {
          ...(document.metadata as Record<string, unknown> | null ?? {}),
          ...(chunk.metadata ?? {}),
          startLine: chunk.startLine,
          endLine: chunk.endLine,
          ...(chunk.language ? { language: chunk.language } : {}),
        },
      }));

      await insertDocumentChunks(chunkInserts);

      // 8. Transition to indexed
      await transitionDocumentStatus({
        documentId,
        from: 'processing',
        to: 'indexed',
      });

      // 9. Publish progress to Redis PubSub
      const redis = getRedis();
      await redis.publish(
        `index:progress:${collectionId}`,
        JSON.stringify({
          type: 'index:progress',
          collectionId,
          documentId,
          documentName: document.name,
          status: 'indexed',
        }),
      );

      log.info(
        { chunkCount: chunks.length, provider: embedResult.provider },
        'Document embedded successfully',
      );
    } finally {
      await embeddingProvider.dispose();
    }
  } catch (error) {
    const errorMessage =
      error instanceof Error ? error.message : String(error);

    log.error({ err: error }, 'Embed job failed');

    await transitionDocumentStatus({
      documentId,
      from: 'processing',
      to: 'error',
      errorMessage,
    }).catch((transitionErr) => {
      log.error(
        { err: transitionErr },
        'Failed to transition document to error status',
      );
    });

    throw error;
  }
}
