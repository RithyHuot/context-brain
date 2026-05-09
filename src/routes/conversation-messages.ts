import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { eq, asc } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import type { Database } from '../db/index.js';
import { conversations, conversationMessages, collections } from '../db/schema.js';
import { selectContextBlocks } from '../chat/knapsack.js';
import { assemblePrompt } from '../chat/context-assembly.js';
import { getModelCategory, getSectionBudgets, estimateTokens } from '../chat/token-budget.js';
import { buildProviderCommand } from '../chat/provider-commands.js';
import { buildChildEnv } from '../chat/env-allowlist.js';
import { spawnCli } from '../chat/cli-spawner.js';
import { createSSEHeaders, formatSSEEvent, startSseHeartbeat } from '../chat/sse-stream.js';
import { generateTitle } from './conversations.js';
import { AppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import type { ProviderFallbackChain } from '../chat/provider-fallback.js';
import type { ContextBlock, ConversationMessage, ProviderId } from '../chat/types.js';
import { getPipeline } from './collection-pipeline.js';
import { mergeContextConfig, validateContextConfig, type ContextConfig } from '../retrieval/context-config.js';
import { parseJsonProviderOutput, MAX_JSON_BUFFER_BYTES } from '../chat/response-parser.js';
import { OllamaClient } from '../embedding/ollama-client.js';
import { loadConfig } from '../config.js';
import { rewriteQuery } from '../retrieval/query-rewriter.js';
import { parseStreamJsonLine } from '../chat/stream-json-parser.js';
import { writeMcpConfig, type McpConfigHandle } from '../chat/claude-mcp-config.js';
import { mintToken } from '../mcp/gateway/gateway-auth.js';

const uuidSchema = z.string().uuid();

/** Narrows the Drizzle-inferred `string` role to the ConversationMessage union. */
function isValidRole(role: string): role is 'user' | 'assistant' | 'system' {
  return role === 'user' || role === 'assistant' || role === 'system';
}

function validateUuid(id: string, field = 'id'): string {
  const result = uuidSchema.safeParse(id);
  if (!result.success) {
    throw AppError.validation('Invalid UUID format', [
      { path: field, message: 'Must be a valid UUID' },
    ]);
  }
  return result.data;
}

/** Maximum allowed length for a user message. */
const MAX_CONTENT_LENGTH = 10_000;

/** Timeout for the phi4-mini query rewrite call — must be short enough not to block the SSE stream. */
const REWRITE_TIMEOUT_MS = 5_000;

/** Search function signature used by the answer route. */
export type SearchFn = (
  collectionId: string,
  query: string,
  options?: Partial<ContextConfig>,
) => Promise<{
  results: Array<{
    chunkId: string;
    documentId: string;
    content: string;
    score: number;
    metadata?: { filepath?: string; wasSummarized?: boolean; originalLength?: number };
  }>;
  totalCandidates: number;
  rerankerTier: 1 | 2 | 3;
  cacheHit: boolean;
  latencyMs: number;
}>;


/**
 * Register the single-shot answer endpoint.
 * POST /api/collections/:id/answer
 *
 * Retrieves chunks from the collection and streams an LLM answer
 * without any conversation history or persistence.
 */
export function buildAnswerRoute(
  fastify: FastifyInstance,
  deps: { db: Database; searchFn: SearchFn; providerChain: ProviderFallbackChain },
) {
  fastify.post('/api/collections/:id/answer', async (request, reply) => {
    const { id: rawId } = request.params as { id: string };
    const collectionId = validateUuid(rawId, 'collectionId');

    const { query, topK, model, contextConfig } = (request.body ?? {}) as {
      query?: string;
      topK?: number;
      // model hint accepted; provider selection (claude/ollama/gemini) is handled by ProviderFallbackChain
      model?: string;
      contextConfig?: Partial<ContextConfig>;
    };

    if (!query || query.trim().length === 0) {
      throw AppError.validation('query is required', [
        { path: 'query', message: 'This field is required' },
      ]);
    }

    if (query.length > MAX_CONTENT_LENGTH) {
      throw AppError.validation(
        `query must be ${MAX_CONTENT_LENGTH.toLocaleString()} characters or fewer`,
        [{ path: 'query', message: `Exceeds maximum length of ${MAX_CONTENT_LENGTH} characters` }],
      );
    }

    // Merge top-level topK with contextConfig (top-level wins, mirrors /search).
    const configOverrides: Partial<ContextConfig> = {
      ...contextConfig,
      ...(topK !== undefined && { topK }),
    };

    // validateContextConfig throws AppError.validation on invalid ranges;
    // the error handler plugin turns that into a 400 response.
    validateContextConfig(configOverrides);

    // Verify collection exists
    const collection = await deps.db.query.collections.findFirst({
      where: eq(collections.id, collectionId),
    });
    if (!collection) {
      throw AppError.notFound('Collection', collectionId);
    }

    // Set up SSE stream — uses answer:* event names (not chat:*)
    const sseHeaders = createSSEHeaders();
    reply.hijack();
    reply.raw.writeHead(200, sseHeaders);
    // Disable Nagle so individual small writes hit the wire immediately;
    // SSE messages are tiny and coalescing them delays chunk delivery.
    // Guarded because light-my-request's inject mock uses a Writable stub
    // without setNoDelay — calling it blind throws and leaves the response
    // without an end().
    if (typeof reply.raw.socket?.setNoDelay === 'function') {
      reply.raw.socket.setNoDelay(true);
    }

    const write = (data: string) => reply.raw.write(data);

    // Keepalive: flushes headers on the first write and keeps the stream
    // alive through long idle gaps (Claude MCP tool-call thinking). Without
    // this, dev proxies / reverse proxies drop the socket mid-turn and the
    // client never sees answer:done.
    const stopHeartbeat = startSseHeartbeat(write);

    const abortController = new AbortController();
    request.raw.on('close', () => {
      abortController.abort();
    });

    try {
      const { searchFn, providerChain } = deps;
      const modelCategory = getModelCategory(model);
      const budgets = getSectionBudgets(modelCategory);

      // Retrieve and select context — gracefully degrade to empty results if
      // retrieval fails (matches the chat route's behavior so an Ollama outage
      // doesn't 500 the Ask AI flow; the model still answers, just without RAG).
      let searchResults: Awaited<ReturnType<typeof searchFn>>;
      try {
        searchResults = await searchFn(collectionId, query.trim(), configOverrides);
      } catch (searchErr) {
        logger.warn({ err: searchErr, collectionId }, 'answer route: retrieval search failed; continuing with empty context');
        searchResults = {
          results: [],
          totalCandidates: 0,
          rerankerTier: 3 as const,
          cacheHit: false,
          latencyMs: 0,
        };
      }

      const blocks: ContextBlock[] = searchResults.results.map((r) => ({
        source: 'vector-search',
        content: r.content,
        tokens: estimateTokens(r.content),
        score: r.score,
        compressionRatio: 1.0,
        documentId: r.documentId,
        documentName: r.metadata?.filepath,
        chunkId: r.chunkId,
      }));

      const { selected, pruned } = selectContextBlocks(blocks, budgets.middle);

      // Assemble prompt (no conversation history)
      const { prompt, renderedBlocks } = assemblePrompt({
        userMessage: query.trim(),
        conversationHistory: [],
        selectedBlocks: selected,
        modelCategory,
      });

      // Spawn CLI
      const env = buildChildEnv();
      const cfg = loadConfig();
      let fullResponse = '';
      let jsonOutputBuffer = '';
      let jsonOutputMode = false;
      let streamJsonMode = false;
      // Stream-json captures the final authoritative text from the `result`
      // envelope; intermediate `text` events are the streaming preview the
      // client sees in real time, but we persist final.text to avoid keeping
      // any superseded thinking.
      let streamJsonFinalText = '';
      let bufferOverflowed = false;
      let lastProviderId: ProviderId | null = null;

      await providerChain.execute(
        async (providerId: ProviderId, binaryPath: string) => {
          // Reset per-attempt accumulators — falling through from Claude to
          // Ollama must not inherit Claude's partial buffer.
          jsonOutputBuffer = '';
          streamJsonFinalText = '';
          bufferOverflowed = false;

          // Signal the UI to discard any state from the previous attempt.
          if (lastProviderId !== null && lastProviderId !== providerId) {
            write(formatSSEEvent('answer:provider_changed', { collectionId, provider: providerId }));
          }
          lastProviderId = providerId;

          // MCP sandbox — only Claude, only when feature is enabled. The tmp
          // config file lives for exactly this spawn and is removed in finally.
          let mcpHandle: McpConfigHandle | null = null;
          try {
            let mcpConfigPath: string | undefined;
            if (providerId === 'claude' && cfg.CLAUDE_MCP_ENABLED) {
              const token = mintToken({
                collectionId,
                secret: cfg.MCP_GATEWAY_TOKEN_SECRET as string,
                ttlMs: cfg.MCP_GATEWAY_TOKEN_TTL_MS,
              });
              const gatewayUrl = `http://127.0.0.1:${cfg.PORT}/mcp/${collectionId}/rpc`;
              mcpHandle = writeMcpConfig({ gatewayUrl, token });
              mcpConfigPath = mcpHandle.path;
            }

            const cmd = buildProviderCommand({
              provider: providerId,
              binaryPath,
              prompt,
              model,
              mcpConfigPath,
            });
            jsonOutputMode = cmd.outputFormat === 'json';
            streamJsonMode = cmd.outputFormat === 'stream-json';

            return await spawnCli({
              command: cmd.command,
              args: cmd.args,
              env,
              stdin: cmd.useStdin ? cmd.stdinContent : undefined,
              signal: abortController.signal,
              onStdoutLine: (line) => {
                if (streamJsonMode) {
                  // Claude --output-format stream-json: NDJSON events per line.
                  const events = parseStreamJsonLine(line);
                  for (const ev of events) {
                    switch (ev.kind) {
                      case 'text':
                        write(formatSSEEvent('answer:chunk', { collectionId, content: ev.text }));
                        break;
                      case 'tool_call':
                        write(formatSSEEvent('answer:tool_call', {
                          collectionId,
                          toolCallId: ev.id,
                          name: ev.name,
                          input: ev.input,
                        }));
                        break;
                      case 'tool_result':
                        write(formatSSEEvent('answer:tool_result', {
                          collectionId,
                          toolCallId: ev.id,
                          content: ev.content,
                          isError: ev.isError,
                        }));
                        break;
                      case 'final':
                        streamJsonFinalText = ev.text;
                        break;
                      case 'error':
                        logger.warn({ collectionId, error: ev.message }, 'answer route: stream-json error event');
                        break;
                    }
                  }
                } else if (jsonOutputMode) {
                  // Claude/Gemini non-MCP: accumulate JSON — parse after process exits
                  if (!bufferOverflowed && jsonOutputBuffer.length + line.length <= MAX_JSON_BUFFER_BYTES) {
                    jsonOutputBuffer += line + '\n';
                  } else {
                    bufferOverflowed = true;
                  }
                } else {
                  // Ollama: plain text stream. The spawner splits on \n and drops
                  // the separator, so re-add it here — otherwise Ollama's TTY word
                  // wrap (via `script`) collapses wrap-boundary words on the client
                  // (e.g. "see\n" + "seems" → "seeseems"). Also strip a trailing \r
                  // introduced by PTY onlcr conversion of \n to \r\n.
                  const cleaned = line.endsWith('\r') ? line.slice(0, -1) : line;
                  const chunkContent = cleaned + '\n';
                  if (!bufferOverflowed && fullResponse.length + chunkContent.length <= MAX_JSON_BUFFER_BYTES) {
                    fullResponse += chunkContent;
                    write(formatSSEEvent('answer:chunk', { collectionId, content: chunkContent }));
                  } else {
                    bufferOverflowed = true;
                  }
                }
              },
            });
          } finally {
            mcpHandle?.cleanup();
          }
        },
      );

      if (bufferOverflowed) {
        logger.warn({ collectionId }, 'answer route: provider output exceeded buffer cap');
        throw new Error('The provider response was too large to process');
      }

      // For Claude non-MCP / Gemini: extract user-readable text from accumulated JSON.
      if (jsonOutputMode && jsonOutputBuffer.trim()) {
        const extracted = parseJsonProviderOutput(jsonOutputBuffer);
        if (!extracted) {
          logger.warn({ collectionId }, 'answer route: provider JSON output could not be parsed');
          throw new Error('The provider returned an unreadable response');
        }
        fullResponse = extracted;
        write(formatSSEEvent('answer:chunk', { collectionId, content: extracted }));
      }

      // For Claude MCP (stream-json): the final event is authoritative.
      // Intermediate text events were streamed live; we keep the final text
      // for totalTokens accounting.
      if (streamJsonMode && streamJsonFinalText) {
        fullResponse = streamJsonFinalText;
      }

      // Emit sources — renderedBlocks are what the LLM actually saw;
      // knapsack-selected but not rendered blocks (overhead pushed them over
      // budget) and pruned blocks are marked used:false.
      const renderedIds = new Set(
        renderedBlocks.map((b) => b.chunkId).filter((id): id is string => id !== undefined),
      );
      const truncateContent = (text: string) =>
        text.length > 2000 ? text.slice(0, 2000) + '…' : text;
      const allChunks = [
        ...renderedBlocks.map((b) => ({
          documentId: b.documentId ?? '',
          name: b.documentName ?? 'unknown',
          score: b.score,
          content: truncateContent(b.content),
          used: true,
        })),
        ...[...selected.filter((b) => b.chunkId === undefined || !renderedIds.has(b.chunkId)), ...pruned].map((b) => ({
          documentId: b.documentId ?? '',
          name: b.documentName ?? 'unknown',
          score: b.score,
          content: truncateContent(b.content),
          used: false,
        })),
      ];
      write(formatSSEEvent('answer:sources', {
        collectionId,
        chunks: allChunks,
        rerankerTier: searchResults.rerankerTier,
        cacheHit: searchResults.cacheHit,
        latencyMs: searchResults.latencyMs,
      }));
      write(formatSSEEvent('answer:done', { collectionId, totalTokens: estimateTokens(fullResponse) }));
    } catch (error: unknown) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      write(formatSSEEvent('answer:error', { collectionId, error: errorMessage, code: 'INTERNAL_ERROR' }));
    } finally {
      stopHeartbeat();
      if (!reply.raw.writableEnded) {
        reply.raw.end();
      }
    }
  });
}

/**
 * Register conversation message endpoints.
 * Uses the provider fallback chain (Claude → Ollama → Gemini) via CLI passthrough —
 * Ollama handles embeddings and summarization; the capable CLI models handle reasoning.
 *
 * POST /api/conversations/:id/messages
 *   - Validates conversation, saves user message, retrieves RAG context,
 *     assembles a prompt with full conversation history, spawns the CLI,
 *     streams each stdout line as a chat:chunk SSE event, then persists
 *     the assembled assistant message.
 *
 * Note: GET /api/conversations/:id/messages is handled by conversationsRoutes
 * in src/routes/conversations.ts to avoid route conflicts.
 */
export function buildConversationMessagesRoute(
  fastify: FastifyInstance,
  deps: { providerChain: ProviderFallbackChain },
): void {
  // POST /api/conversations/:id/messages — stream SSE via CLI passthrough
  fastify.post<{ Params: { id: string } }>(
    '/api/conversations/:id/messages',
    async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      const { id: conversationId } = request.params;

      // Non-UUID id → 404 (consistent with other resource endpoints)
      if (!uuidSchema.safeParse(conversationId).success) {
        throw AppError.notFound('Conversation', conversationId);
      }

      const body = (request.body ?? {}) as {
        content?: unknown;
        contextConfig?: unknown;
        model?: string;
      };
      const content = body.content;

      // content missing or not a string → 400
      if (content === undefined || content === null || typeof content !== 'string') {
        throw AppError.validation('Invalid request body', [
          { path: 'content', message: 'content is required' },
        ]);
      }

      // whitespace-only or empty → 400
      if (content.trim().length === 0) {
        throw AppError.validation('Invalid request body', [
          { path: 'content', message: 'content must be non-empty' },
        ]);
      }

      if (content.trim().length > MAX_CONTENT_LENGTH) {
        throw AppError.validation(
          `content must be ${MAX_CONTENT_LENGTH.toLocaleString()} characters or fewer`,
          [{ path: 'content', message: `Exceeds maximum length of ${MAX_CONTENT_LENGTH} characters` }],
        );
      }

      const rawContextConfig = body.contextConfig as Partial<ContextConfig> | undefined;
      const model = typeof body.model === 'string' ? body.model : undefined;

      // Load config early so a misconfiguration returns a 500 before any DB work.
      const cfg = loadConfig();

      const db = getDb();

      const conversation = await db.query.conversations.findFirst({
        where: eq(conversations.id, conversationId),
      });
      if (!conversation) {
        throw AppError.notFound('Conversation', conversationId);
      }

      // Validate and merge contextConfig before any DB writes so a bad config
      // returns a proper 400 rather than an orphaned user message in the DB.
      if (rawContextConfig) {
        validateContextConfig(rawContextConfig);
      }
      const config = mergeContextConfig(rawContextConfig ?? {}, {
        hydeEnabled: cfg.RAG_HYDE_ENABLED,
        queryExpansionEnabled: cfg.QUERY_REWRITE_ENABLED,
      });

      // Load prior messages for history (before saving the new user message)
      const priorMessages = await db.query.conversationMessages.findMany({
        where: eq(conversationMessages.conversationId, conversationId),
        orderBy: [asc(conversationMessages.createdAt)],
        limit: 40,
      });

      // Persist the user message
      await db.insert(conversationMessages).values({
        conversationId,
        role: 'user',
        content: content.trim(),
      });

      // Auto-title on first message
      if (!conversation.title && priorMessages.length === 0) {
        await db
          .update(conversations)
          .set({ title: generateTitle(content.trim()), updatedAt: new Date() })
          .where(eq(conversations.id, conversationId));
      } else {
        // Update conversation timestamp
        await db
          .update(conversations)
          .set({ updatedAt: new Date() })
          .where(eq(conversations.id, conversationId));
      }

      // Take control of the raw socket for SSE
      reply.hijack();
      reply.raw.writeHead(200, createSSEHeaders());
      // Disable Nagle — SSE messages are small and coalescing delays delivery.
      // Guarded because light-my-request's inject mock uses a Writable stub
      // without setNoDelay; calling it unguarded throws and leaves the
      // hijacked response without an end().
      if (typeof reply.raw.socket?.setNoDelay === 'function') {
        reply.raw.socket.setNoDelay(true);
      }

      const sendEvent = (event: string, data: unknown): void => {
        reply.raw.write(formatSSEEvent(event, data));
      };

      // Keepalive: flushes headers on the first write and keeps the stream
      // alive through long idle gaps between Claude MCP tool calls. Without
      // this, intermediaries (Next.js dev rewrites, reverse proxies) drop
      // the socket before chat:done is delivered — the server finishes and
      // persists both messages, but the client stays stuck at "thinking".
      const stopHeartbeat = startSseHeartbeat((d) => reply.raw.write(d));

      // Hoist to outer scope so the catch block can access them for partial persistence
      let renderedBlocks: ContextBlock[] = [];
      let assistantContent = '';

      try {
        // 1. Retrieve context — gracefully degrade to empty results if the
        //    embedding provider is unavailable (e.g. in tests without Ollama).
        const pipeline = getPipeline();

        // Rewrite follow-up queries using recent conversation history (turns 2+).
        // First message (priorMessages empty) goes to retrieval unchanged.
        // A new OllamaClient with a 5 s timeout is used so a slow phi4-mini call
        // never blocks the conversation for more than that.
        let searchQuery = content.trim();
        if (priorMessages.length > 0 && config.queryExpansionEnabled) {
          const recentHistory: ConversationMessage[] = priorMessages
            .filter((m) => isValidRole(m.role))
            .slice(-6)
            .map((m) => ({
              ...m,
              role: m.role as 'user' | 'assistant' | 'system',
              sources: m.sources as Array<{ documentId: string; name: string; score: number }> | null,
              metadata: m.metadata as Record<string, unknown> | null,
            }));
          // A fresh client per request is intentional: OllamaClient is a thin
          // fetch wrapper with no persistent state. Node's built-in fetch reuses
          // the underlying TCP connection pool, so there is no reconnect overhead.
          const rewriteClient = new OllamaClient({
            baseUrl: cfg.OLLAMA_URL,
            generateTimeoutMs: REWRITE_TIMEOUT_MS,
          });
          searchQuery = await rewriteQuery(content.trim(), recentHistory, rewriteClient, cfg.QUERY_REWRITE_MODEL);
        }

        let searchResult: Awaited<ReturnType<ReturnType<typeof getPipeline>['search']>>;
        try {
          searchResult = await pipeline.search({
            collectionId: conversation.collectionId,
            query: searchQuery,
            config,
          });
        } catch (searchErr) {
          logger.warn({ err: searchErr, conversationId }, 'Retrieval search failed; continuing with empty context');
          searchResult = { results: [], totalCandidates: 0, rerankerTier: 3 as const, cacheHit: false, latencyMs: 0 };
        }

        // 2. Knapsack selection — keeps the most valuable chunks within the prompt budget
        const modelCategory = getModelCategory(model);
        const budgets = getSectionBudgets(modelCategory);

        const allBlocks: ContextBlock[] = searchResult.results.map((r) => ({
          source: 'vector-search',
          content: r.content,
          tokens: estimateTokens(r.content),
          score: r.score,
          compressionRatio: 1.0,
          documentId: r.documentId,
          documentName: (r.metadata as { filepath?: string } | undefined)?.filepath,
          chunkId: r.chunkId,
        }));

        const { selected, pruned } = selectContextBlocks(allBlocks, budgets.middle);

        // 3. Build prompt with full conversation history for multi-turn context.
        //    assemblePrompt renders blocks one-by-one and stops at the budget boundary,
        //    so renderedBlocks is the exact set the LLM will see (may be smaller than
        //    selected when per-block header/separator overhead pushes total over budget).
        const history: ConversationMessage[] = priorMessages
          .filter((m) => isValidRole(m.role))
          .map((m) => ({
            ...m,
            role: m.role as 'user' | 'assistant' | 'system',
            sources: m.sources as Array<{ documentId: string; name: string; score: number }> | null,
            metadata: m.metadata as Record<string, unknown> | null,
          }));

        const { prompt, renderedBlocks: assembled } = assemblePrompt({
          userMessage: content.trim(),
          conversationHistory: history,
          selectedBlocks: selected,
          modelCategory,
        });
        renderedBlocks = assembled;

        // 4. Sources event — emitted after assembly so used:true reflects what the
        //    LLM actually received, not just what the knapsack selected.
        const renderedIds = new Set(
          renderedBlocks.map((b) => b.chunkId).filter((id): id is string => id !== undefined),
        );
        const truncateChunkContent = (text: string) =>
          text.length > 2000 ? text.slice(0, 2000) + '…' : text;
        sendEvent('chat:sources', {
          conversationId,
          chunks: [
            ...renderedBlocks.map((b) => ({
              documentId: b.documentId ?? '',
              name: b.documentName ?? 'unknown',
              score: b.score,
              content: truncateChunkContent(b.content),
              used: true,
            })),
            ...[...selected.filter((b) => b.chunkId === undefined || !renderedIds.has(b.chunkId)), ...pruned].map((b) => ({
              documentId: b.documentId ?? '',
              name: b.documentName ?? 'unknown',
              score: b.score,
              content: truncateChunkContent(b.content),
              used: false,
            })),
          ],
        });

        // 5. Spawn CLI via provider fallback chain; stream each stdout line as chat:chunk
        const env = buildChildEnv();
        const clientGone = new AbortController();
        request.raw.on('close', () => clientGone.abort());

        let jsonOutputBuffer = '';
        let jsonOutputMode = false;
        let streamJsonMode = false;
        let streamJsonFinalText = '';
        // Tool-call log: persisted on the assistant message's metadata for
        // debuggability. Capped so a runaway model doesn't bloat a row.
        const streamJsonToolCalls: Array<{ id: string; name: string; input: unknown; resultContent?: string; isError?: boolean }> = [];
        const MAX_TOOL_CALLS_PERSISTED = 50;
        let bufferOverflowed = false;
        let lastProviderId: ProviderId | null = null;

        await deps.providerChain.execute(
          async (providerId: ProviderId, binaryPath: string) => {
            jsonOutputBuffer = '';
            streamJsonFinalText = '';
            bufferOverflowed = false;

            // Fallback signal — UI discards any partial state from the prior provider.
            if (lastProviderId !== null && lastProviderId !== providerId) {
              sendEvent('chat:provider_changed', { conversationId, provider: providerId });
              // Reset accumulated text so the persisted message doesn't mix outputs.
              assistantContent = '';
              streamJsonToolCalls.length = 0;
            }
            lastProviderId = providerId;

            let mcpHandle: McpConfigHandle | null = null;
            try {
              let mcpConfigPath: string | undefined;
              if (providerId === 'claude' && cfg.CLAUDE_MCP_ENABLED) {
                const token = mintToken({
                  collectionId: conversation.collectionId,
                  secret: cfg.MCP_GATEWAY_TOKEN_SECRET as string,
                  ttlMs: cfg.MCP_GATEWAY_TOKEN_TTL_MS,
                });
                const gatewayUrl = `http://127.0.0.1:${cfg.PORT}/mcp/${conversation.collectionId}/rpc`;
                mcpHandle = writeMcpConfig({ gatewayUrl, token });
                mcpConfigPath = mcpHandle.path;
              }

              const cmd = buildProviderCommand({
                provider: providerId,
                binaryPath,
                prompt,
                model,
                mcpConfigPath,
              });
              jsonOutputMode = cmd.outputFormat === 'json';
              streamJsonMode = cmd.outputFormat === 'stream-json';

              return await spawnCli({
                command: cmd.command,
                args: cmd.args,
                env,
                stdin: cmd.useStdin ? cmd.stdinContent : undefined,
                signal: clientGone.signal,
                onStdoutLine: (line) => {
                  if (streamJsonMode) {
                    const events = parseStreamJsonLine(line);
                    for (const ev of events) {
                      switch (ev.kind) {
                        case 'text':
                          sendEvent('chat:chunk', { conversationId, content: ev.text });
                          break;
                        case 'tool_call': {
                          if (streamJsonToolCalls.length < MAX_TOOL_CALLS_PERSISTED) {
                            streamJsonToolCalls.push({ id: ev.id, name: ev.name, input: ev.input });
                          }
                          sendEvent('chat:tool_call', {
                            conversationId,
                            toolCallId: ev.id,
                            name: ev.name,
                            input: ev.input,
                          });
                          break;
                        }
                        case 'tool_result': {
                          // Attach the result to its matching call for metadata persistence.
                          const match = streamJsonToolCalls.find((tc) => tc.id === ev.id);
                          if (match) {
                            match.resultContent = ev.content;
                            match.isError = ev.isError;
                          }
                          sendEvent('chat:tool_result', {
                            conversationId,
                            toolCallId: ev.id,
                            content: ev.content,
                            isError: ev.isError,
                          });
                          break;
                        }
                        case 'final':
                          streamJsonFinalText = ev.text;
                          break;
                        case 'error':
                          logger.warn(
                            { conversationId, error: ev.message },
                            'chat route: stream-json error event',
                          );
                          break;
                      }
                    }
                  } else if (jsonOutputMode) {
                    if (!bufferOverflowed && jsonOutputBuffer.length + line.length <= MAX_JSON_BUFFER_BYTES) {
                      jsonOutputBuffer += line + '\n';
                    } else {
                      bufferOverflowed = true;
                    }
                  } else {
                    // Ollama: plain text stream. See answer-route comment — re-add
                    // the \n stripped by the line splitter so wrap-boundary words
                    // don't collapse on the client; also trim PTY-injected \r.
                    const cleaned = line.endsWith('\r') ? line.slice(0, -1) : line;
                    const chunkContent = cleaned + '\n';
                    if (!bufferOverflowed && assistantContent.length + chunkContent.length <= MAX_JSON_BUFFER_BYTES) {
                      assistantContent += chunkContent;
                      sendEvent('chat:chunk', { conversationId, content: chunkContent });
                    } else {
                      bufferOverflowed = true;
                    }
                  }
                },
              });
            } finally {
              mcpHandle?.cleanup();
            }
          },
        );

        if (bufferOverflowed) {
          logger.warn({ conversationId }, 'chat route: provider output exceeded buffer cap');
          sendEvent('chat:error', { conversationId, error: 'The provider response was too large to process' });
          if (!reply.raw.writableEnded) reply.raw.end();
          return;
        }

        // For Claude/Gemini non-MCP: extract user-readable text from accumulated JSON
        if (jsonOutputMode && jsonOutputBuffer.trim()) {
          const extracted = parseJsonProviderOutput(jsonOutputBuffer);
          if (!extracted) {
            logger.warn({ conversationId }, 'chat route: provider JSON output could not be parsed');
            sendEvent('chat:error', { conversationId, error: 'The provider returned an unreadable response' });
            if (!reply.raw.writableEnded) reply.raw.end();
            return;
          }
          assistantContent = extracted;
          sendEvent('chat:chunk', { conversationId, content: extracted });
        }

        // For Claude MCP (stream-json): the final event is authoritative.
        if (streamJsonMode && streamJsonFinalText) {
          assistantContent = streamJsonFinalText;
        }

        // Trim trailing newline accumulated from Ollama line-by-line streaming
        assistantContent = assistantContent.trimEnd();

        // 6. Persist assistant message — sources uses renderedBlocks (what the LLM saw);
        //    tool calls are persisted in metadata for debugging / future UI features.
        await db.insert(conversationMessages).values({
          conversationId,
          role: 'assistant',
          content: assistantContent,
          sources: renderedBlocks.map((b) => ({
            documentId: b.documentId ?? '',
            name: b.documentName ?? 'unknown',
            score: b.score,
          })),
          metadata: streamJsonToolCalls.length > 0 ? { toolCalls: streamJsonToolCalls } : null,
        });

        // 7. Done event
        sendEvent('chat:done', {
          conversationId,
          totalTokens: estimateTokens(assistantContent),
        });
        if (!reply.raw.writableEnded) reply.raw.end();
      } catch (err) {
        // If we have a partial response, persist it before ending
        if (assistantContent.length > 0) {
          try {
            await db.insert(conversationMessages).values({
              conversationId,
              role: 'assistant',
              content: assistantContent.trimEnd(),
              sources: renderedBlocks.map((b) => ({
                documentId: b.documentId ?? '',
                name: b.documentName ?? 'unknown',
                score: b.score,
              })),
              // Tool calls captured up to the crash point, if any.
              metadata: null,
            });
          } catch {
            // ignore persistence error during error handling
          }
        }
        // Only forward user-facing AppError messages (4xx); mask internal errors to avoid leaking architecture details
        const message =
          err instanceof AppError && err.statusCode < 500
            ? err.message
            : 'An error occurred while generating a response';
        sendEvent('chat:error', { conversationId, error: message });
        if (!reply.raw.writableEnded) reply.raw.end();
      } finally {
        stopHeartbeat();
      }
    },
  );
}
