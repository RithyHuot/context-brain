import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import { collections } from '../db/schema.js';
import {
  validateContextConfig,
  mergeContextConfig,
  type ContextConfig,
} from '../retrieval/context-config.js';
import { type SearchResponse } from '../retrieval/retrieval-pipeline.js';
import { getPipeline } from './collection-pipeline.js';
import { loadConfig } from '../config.js';

const uuidSchema = z.string().uuid();

interface SearchBody {
  query: string;
  topK?: number;
  similarityThreshold?: number;
  keywords?: string[];
  contextConfig?: Partial<ContextConfig>;
}

interface SearchParams {
  id: string;
}

/**
 * POST /api/collections/:id/search
 *
 * Hybrid search within a collection.
 * Body: {query, topK?, similarityThreshold?, keywords?, contextConfig?}
 * Returns: {results, totalCandidates, rerankerTier, cacheHit, latencyMs}
 *
 */
export async function searchRoute(fastify: FastifyInstance): Promise<void> {
  fastify.post<{ Params: SearchParams; Body: SearchBody }>(
    '/api/collections/:id/search',
    async (request: FastifyRequest<{ Params: SearchParams; Body: SearchBody }>, reply: FastifyReply) => {
      const { id: collectionId } = request.params;
      const { query, topK, similarityThreshold, keywords, contextConfig } = request.body ?? {};

      // Validate collection ID is a UUID before hitting the DB
      if (!uuidSchema.safeParse(collectionId).success) {
        return reply.status(404).send({
          error: { code: 'NOT_FOUND', message: `Collection not found: ${collectionId}` },
        });
      }

      // Validate required fields
      if (!query || typeof query !== 'string' || query.trim().length === 0) {
        return reply.status(400).send({
          error: {
            code: 'VALIDATION_ERROR',
            message: 'query is required and must be a non-empty string',
          },
        });
      }

      if (query.length > 10_000) {
        return reply.status(400).send({
          error: {
            code: 'VALIDATION_ERROR',
            message: 'query must be 10,000 characters or fewer',
          },
        });
      }

      // Merge top-level params with contextConfig (top-level takes precedence)
      const configOverrides: Partial<ContextConfig> = {
        ...contextConfig,
        ...(topK !== undefined && { topK }),
        ...(similarityThreshold !== undefined && { similarityThreshold }),
        ...(keywords !== undefined && { keywords }),
      };

      // Validate
      try {
        validateContextConfig(configOverrides);
      } catch (err) {
        return reply.status(400).send({
          error: {
            code: 'VALIDATION_ERROR',
            message: (err as Error).message,
          },
        });
      }

      const config = mergeContextConfig(configOverrides, { hydeEnabled: loadConfig().RAG_HYDE_ENABLED });

      // Verify collection exists
      const db = getDb();
      const collection = await db.query.collections.findFirst({
        where: eq(collections.id, collectionId),
      });

      if (!collection) {
        return reply.status(404).send({
          error: {
            code: 'NOT_FOUND',
            message: `Collection not found: ${collectionId}`,
          },
        });
      }

      // Execute search pipeline
      const pipeline = getPipeline();
      const result: SearchResponse = await pipeline.search({
        collectionId,
        query: query.trim(),
        config,
      });

      return reply.status(200).send(result);
    },
  );
}
