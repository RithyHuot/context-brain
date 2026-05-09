# Context Brain

## Project Overview

Context Brain is an AI-powered code context and RAG platform. It indexes code collections, chunks documents, embeds them for semantic search, and supports conversational Q&A over codebase context.

**Backend:** Fastify 5 + TypeScript (NodeNext) · PostgreSQL 16 + pgvector · Redis 7 · Drizzle ORM · Vitest · pnpm 9+

**Frontend:** Next.js 16 (App Router) · React 19 · Tailwind CSS 4 · TanStack Query v5 · Prism.js

## Architecture

```
src/
├── server.ts          # Fastify bootstrap + listen (entry point)
├── app.ts             # Fastify app factory (testable)
├── config.ts          # Zod-validated env var loader + named config exports
├── db/
│   ├── index.ts                # Drizzle client singleton
│   ├── schema.ts               # All table definitions
│   ├── migrate.ts              # Migration runner
│   └── pgvector-operations.ts  # insertDocumentChunks, deleteDocumentChunks (pgvector)
├── ingestion/
│   ├── chunking/
│   │   ├── index.ts       # Strategy router + selectStrategy()
│   │   ├── types.ts       # Chunk, ChunkingOptions, ChunkingStrategy
│   │   ├── paragraph.chunker.ts
│   │   ├── recursive.chunker.ts
│   │   ├── markdown.chunker.ts
│   │   └── code.chunker.ts
│   ├── tree-sitter/
│   │   ├── loader.ts      # WASM grammar loader (singleton)
│   │   └── node-splitter.ts
│   ├── file-walker.ts     # .gitignore-aware directory walker (honors core.excludesFile)
│   ├── language-detect.ts # Extension → language mapping
│   ├── mime-detect.ts     # MIME type detection
│   ├── hash.ts            # SHA-256 file hashing
│   ├── git-stats.ts       # Git commit count extraction
│   ├── import-graph.ts    # Import/require/from parser → ImportEdge[]
│   └── sqlite-index.ts    # Per-repo SQLite index (code_chunks + FTS5 + import_edges)
├── lib/
│   ├── errors.ts      # AppError class + error codes
│   ├── pagination.ts  # Pagination helpers
│   ├── logger.ts      # Pino logger singleton
│   └── redis.ts       # ioredis factory + getRedis() singleton
├── plugins/
│   └── error-handler.ts  # Fastify error handler
├── queues/
│   ├── setup.ts           # BullMQ queue creation + helpers
│   ├── discovery.job.ts   # File discovery processor (walk → hash → enqueue chunks)
│   └── maintenance.job.ts # Orphan sweep (reset stuck docs, clean stale locks)
├── services/
│   └── indexing-lock.ts   # Redis SET NX single-writer lock per collection
├── worker.ts              # BullMQ worker process entry point (createWorkers)
├── routes/
│   ├── health.ts             # GET /api/health, /api/health/ready
│   ├── collections.ts        # Collections CRUD
│   ├── documents.ts          # Documents CRUD
│   ├── conversations.ts      # Conversations CRUD (list/create/get/delete + messages list)
│   ├── conversation-messages.ts # POST :id/messages (RAG → CLI passthrough via ProviderFallbackChain) + buildAnswerRoute
│   ├── sse.routes.ts         # GET /api/sse — Redis PubSub → text/event-stream
│   ├── indexing.routes.ts    # Indexing trigger/cancel/status/cache endpoints
│   ├── search.ts             # POST /api/collections/:id/search
│   └── collection-pipeline.ts # RetrievalPipeline singleton (setPipeline/getPipeline/resetPipeline)
├── chat/
│   ├── types.ts              # ContextBlock, ConversationMessage, SSE event types, SpawnOptions
│   ├── token-budget.ts       # estimateTokens, getModelCategory, getSectionBudgets
│   ├── knapsack.ts           # selectContextBlocks() — greedy value-density selection
│   ├── context-assembly.ts   # assemblePrompt() → { prompt, renderedBlocks } — U-shaped prompt builder; renderedBlocks is the exact set the LLM sees after overhead budget accounting
│   ├── response-parser.ts    # parseJsonProviderOutput() — extracts text from Claude/Gemini --output-format json; MAX_JSON_BUFFER_BYTES cap
│   ├── env-allowlist.ts      # ENV_ALLOWLIST + buildChildEnv() — filters subprocess env
│   ├── cli-resolver.ts       # resolveBinary() + resolveAllProviders() — binary path lookup
│   ├── cli-spawner.ts        # spawnCli() — TTY-wrapped subprocess with timeouts
│   ├── provider-commands.ts  # buildProviderCommand() — Claude/Ollama/Gemini CLI args
│   ├── provider-fallback.ts  # ProviderFallbackChain — retry + circuit breaker
│   ├── sse-stream.ts         # SSEWriter + formatSSEEvent() + createSSEHeaders()
│   ├── json-repair.ts        # repairJson() — one-pass LLM JSON repair
│   └── index.ts              # Barrel exports
├── retrieval/
│   ├── index.ts              # Barrel exports
│   ├── context-config.ts     # ContextConfig type + defaults + validate/merge helpers
│   ├── create-pipeline.ts    # createRetrievalPipeline() factory
│   ├── retrieval-pipeline.ts # RetrievalPipeline orchestrator (search method)
│   ├── hyde.ts               # hydeExpand() — HyDE query expansion (optional step before embedding)
│   ├── vector-search.ts      # pgvector cosine similarity search
│   ├── fts-search.ts         # PostgreSQL full-text search
│   ├── rrf-merge.ts          # Reciprocal Rank Fusion merge
│   ├── mmr.ts                # MMR diversity filter + cosineSimilarity
│   ├── heuristic-boosts.ts   # Keyword, recency, and frequency score boosts
│   ├── dedup.ts              # Per-file chunk deduplication
│   ├── token-budget.ts       # Token estimation + budget enforcement
│   ├── retrieval-cache.ts    # Redis-backed retrieval cache (SHA-256 keys)
│   ├── query-rewriter.ts     # rewriteQuery() — phi4-mini condensing for multi-turn retrieval
│   └── reranker/
│       ├── types.ts          # Reranker types
│       ├── reranker-chain.ts # 3-tier chain: tier1 → tier2 → tier3 fallback
│       ├── tier1-sidecar.ts  # Tier-1: Nemotron sidecar reranker client
│       ├── tier2-in-process.ts # Tier-2: in-process MiniLM cross-encoder
│       └── tier3-fallback.ts # Tier-3: unranked passthrough
├── embedding/
│   ├── ollama-client.ts      # Ollama HTTP client (embed, generate, listTags, chatStream)
│   ├── dimension-guard.ts    # assertDimensionsMatch() + DimensionMismatchError
│   ├── fallback-embedder.ts  # HuggingFace all-MiniLM-L6-v2 in-process fallback
│   ├── embedding-provider.ts # Ollama-first provider with fallback
│   └── index.ts
├── summarization/
│   ├── chunk-summarizer.ts   # phi4-mini summarizer (prepends [Summary: …] to chunk)
│   └── index.ts
├── documents/
│   ├── document-status.ts    # Status state machine + transitionDocumentStatus()
│   └── index.ts
├── workers/
│   ├── embed-job-processor.ts  # BullMQ job handler: chunk→summarize→embed→store
│   ├── embed-worker.ts         # createEmbedWorker() with concurrency + stall config
│   ├── incremental-indexing.ts # shouldSkipDocument() (skips already-indexed docs)
│   └── index.ts
├── mcp/
│   ├── index.ts              # Barrel exports + setupMcpPool() factory
│   ├── types.ts              # Shared MCP types (JSON-RPC, pool, tool results)
│   ├── server/
│   │   ├── json-rpc.ts       # JSON-RPC message parsing and serialization
│   │   └── mcp-worker.ts     # Child process entry point — JSON-RPC stdio handler; stores GrammarLoader per workspace session
│   ├── pool/
│   │   ├── mcp-pool.ts       # Process pool manager (acquire/release/respawn)
│   │   ├── pool-slot.ts      # Single process slot state machine
│   │   └── wait-queue.ts     # Bounded FIFO waiter queue
│   ├── tools/
│   │   ├── registry.ts       # Tool name → handler dispatch map
│   │   ├── find-symbol.ts    # find_symbol tool
│   │   ├── chunk-file.ts     # chunk_file tool
│   │   ├── expand-graph.ts   # expand_graph tool
│   │   ├── go-to-definition.ts # go_to_definition tool
│   │   ├── find-references.ts  # find_references tool
│   │   ├── get-dependencies.ts # get_dependencies tool
│   │   ├── map-reduce-context.ts # map_reduce_context tool
│   │   └── workspace-info.ts # workspace_info tool
│   ├── validation/
│   │   └── path-validator.ts # Workspace root path validation
│   └── health/
│       └── mcp-pool-health.ts # GET /api/health/mcp-pool route
└── health/
    ├── ollama-health.ts  # checkOllamaHealth() — verifies required models present
    ├── health-route.ts   # buildHealthReadyResponse() with hard/soft deps
    └── index.ts
```

### Frontend (`src/app/`, `src/components/`, `src/hooks/`, `src/lib/`)

Next.js App Router pages under `src/app/`. Data fetching via TanStack Query hooks in `src/hooks/`. API client in `src/lib/api-client.ts`. All API calls go through Next.js rewrites (`/api/*` → API server) — no CORS required in development.

- **`tsconfig.app.json`** — Next.js TypeScript config (separate from the backend `tsconfig.json`)
- **`vitest.frontend.config.ts`** — frontend test config (jsdom environment, no PostgreSQL required)
- **`src/lib/constants.ts`** — `QUERY_KEYS` map (TanStack Query cache keys), embedding model list, document statuses

## MCP gateway file layout

```
src/mcp/gateway/
├── index.ts              # Barrel + setupMcpGateway() factory
├── gateway-auth.ts       # mintToken / verifyToken (HMAC-SHA256, timing-safe)
├── session-store.ts      # SessionStore — sessionId → pinned slot + idle timer
├── tool-schemas.ts       # MCP tool descriptors served by tools/list
└── mcp-http-gateway.ts   # Fastify plugin — POST /mcp/:collectionId/rpc
```

## Key Design Decisions

- **pgvector HNSW index** on `document_chunks.embedding` for cosine similarity (m=16, ef_construction=64)
- **tsvector trigger** auto-generates `search_vector` from `content` on insert/update
- **Singleton DB client** (`getDb()`) — always use `resetDb()` in tests
- **Singleton config** (`loadConfig()`) — use `resetConfig()` in tests to avoid cross-test pollution
- **Singleton logger** — imported from `src/lib/logger.ts`; loads config once at startup
- **Singleton grammar loader** (`getGrammarLoader()`) — shared across all chunking calls
- **Error handling** — throw `AppError` from `src/lib/errors.ts`; never throw plain `Error`
- **Chunking strategy router** — `selectStrategy()` maps file paths to strategies: code→code, markdown→markdown, txt/log→paragraph, everything else→recursive
- **BullMQ queues** — created via `createQueues(redis)` with exponential backoff and job deduplication
- **Singleton Redis client** (`getRedis()`) — general-purpose pub/sub and cache connection; always use `resetRedis()` in tests
- **Embedding pipeline** — `EmbeddingProvider` tries Ollama first; falls back to HuggingFace only on connection/timeout errors; `assertDimensionsMatch()` guards against dimension mismatches
- **Summarization** — `ChunkSummarizer` prepends `[Summary: …]` to chunk text before embedding; degrades gracefully on failure
- **Document status** — state machine in `src/documents/document-status.ts`; transitions use optimistic locking (`.returning()` guard for concurrent race detection)
- **Worker process** — `createWorkers(connection, db)` in `src/worker.ts` registers three workers; run separately from the API server
- **SQLite per-repo index** — `SqliteIndex` in `src/ingestion/sqlite-index.ts`; WAL mode + FTS5 trigram; always call `initialize()` before use, `close()` when done
- **Indexing lock** — `IndexingLock` in `src/services/indexing-lock.ts`; Redis SET NX ensures single writer per collection; TTL = `workerConfig.lockDuration / 1000` seconds
- **Named config exports** — config is split into `queueConfig`, `workerConfig`, `chunkingConfig`, `sseConfig`, `maintenanceConfig`, `jobRetentionConfig`; never access via `loadConfig().queues` etc.
- **SSE** — `handleSSE()` in `src/routes/sse.routes.ts` subscribes to both `index:progress:<collectionId>` and `chat:events:<collectionId>` Redis PubSub channels; per-collection monotonic event IDs and a 10-event replay buffer allow reconnecting clients to resume by sending `Last-Event-ID`; use `resetReplayBuffers()` in tests
- **Retrieval pipeline singleton** — `getPipeline()` from `src/routes/collection-pipeline.ts`; must call `setPipeline()` during app bootstrap or it throws; always use `resetPipeline()` in tests
- **3-tier reranker chain** — tier-1 Nemotron sidecar → tier-2 in-process MiniLM cross-encoder → tier-3 unranked passthrough; each tier is tried in order and falls back gracefully on failure. Tier-1 is opt-in via `RERANKER_TIER1_ENABLED` (default `false`) — when disabled the chain starts at tier-2
- **Retrieval cache** — `RetrievalCache` in `src/retrieval/retrieval-cache.ts`; SHA-256 cache key includes query, collectionId, and all result-affecting config fields; TTL controlled by `RAG_CACHE_TTL_MS`
- **HyDE query expansion** — `hydeExpand()` in `src/retrieval/hyde.ts`; replaces the embedding query only (original query still used for FTS and reranker); opt-in per request via `ContextConfig.hydeEnabled` (default `false`), server default from `RAG_HYDE_ENABLED`; 3-second timeout via `Promise.race()` with raw-query fallback on timeout or Ollama error; `hydeEnabled` is included in the retrieval cache key so HyDE-on and HyDE-off results are cached separately
- **Chat system** — `ProviderFallbackChain` in `src/chat/provider-fallback.ts`; tries Claude → Ollama → Gemini in order; circuit breaker opens after 3 consecutive failures; bootstrapped in `buildApp()` via `resolveAllProviders()`
- **CLI subprocess security** — env vars are filtered to an explicit allowlist (`ENV_ALLOWLIST` in `src/chat/env-allowlist.ts`) before `child_process.spawn`; `DATABASE_URL`, `REDIS_URL`, and other secrets are never inherited by child processes
- **MCP process pool** — `McpPool` in `src/mcp/pool/mcp-pool.ts`; pre-warmed child process pool (default 4, `MCP_POOL_SIZE`); bounded FIFO wait queue (`MCP_MAX_WAITERS`); acquire sends `initialize` JSON-RPC, release sends `reset` notification; exponential backoff respawn with permanent death after 3 crashes in 5 minutes
- **MCP worker** — `McpWorkerHandler` in `src/mcp/server/mcp-worker.ts`; child process speaks JSON-RPC over stdio; dispatches tool calls via `createToolRegistry()`; language detection and manifest loading on initialize
- **MCP AST expansion** — `McpInitializeParams` includes `grammarsDir` (passed from `McpPoolOptions`, set at pool creation from `loadConfig().GRAMMARS_DIR`) so the worker doesn't call `loadConfig()` directly; worker creates `new GrammarLoader(grammarsDir)` per workspace session (not a singleton — each session may use a different grammars dir); `chunk_file`, `expand_graph`, and `go_to_definition` use `GrammarLoader.createParser()` for AST-aware behavior with graceful fallback to line/regex when grammar unavailable
- **MCP tool registry** — 8 workspace tools: `find_symbol`, `chunk_file`, `expand_graph`, `go_to_definition`, `find_references`, `get_dependencies`, `map_reduce_context`, `workspace_info`; all file paths validated against workspace root
- **MCP path validation** — `validatePath()` in `src/mcp/validation/path-validator.ts`; rejects absolute paths outside workspace, `../` traversal, null bytes, empty paths
- **MCP SQLite access** — `find_references` and `get_dependencies` open the import graph SQLite DB with `{ readonly: true }` — `get_dependencies` caps at 500 edges and depth 3
- **MCP config** — `MCP_POOL_SIZE` and `MCP_MAX_WAITERS` in Zod-validated config; `mcpPoolConfig` for static defaults (acquireTimeoutMs); `setupMcpPool()` factory reads config, starts pool, registers health route
- **MCP HTTP gateway** — `src/mcp/gateway/` exposes `POST /mcp/:collectionId/rpc` as an MCP-spec JSON-RPC endpoint when `CLAUDE_MCP_ENABLED=true`. Thin facade over `McpPool`: the gateway owns MCP-protocol concerns (`initialize`, `tools/list`, `notifications/initialized`) and forwards `tools/call` to a pool slot pinned to the caller's session. Auth: per-turn HMAC token in `X-MCP-Token` (see `gateway-auth.ts`), bound to `:collectionId`. Sessions: `Mcp-Session-Id` header; the gateway mints the ID on `initialize` and maps `sessionId → {slotHandle, collectionId, sourcePath}`; sessions cannot cross collections — reusing an A session on B's URL is a 401. Path validation: `tools/call` args are passed through `validatePath()` against the session's `sourcePath` so `../`-traversal into sibling collections is rejected server-side. Wired in `src/server.ts` via `setupMcpGateway(app, pool)`.
- **Collection isolation contract** — the collection ID comes from the URL, never from the JSON-RPC body. The gateway — not the client — resolves `collections.sourcePath` from the DB and pins the pool slot to that path via `McpPool.acquire(sourcePath)`. Worker `reset` (sent on release) nullifies workspace-scoped state in `McpWorkerHandler`, so the next session on the same slot cannot see the previous one's repo. **Each concurrent chat turn consumes one slot for its full duration** — raise `MCP_POOL_SIZE` above 4 if >4 concurrent turns are expected.
- **Claude MCP sandbox** — when `CLAUDE_MCP_ENABLED=true`, `/answer` and `/conversations/:id/messages` routes mint a per-turn HMAC token, write a tmp `--mcp-config` (`src/chat/claude-mcp-config.ts` → `MCP_SERVER_NAME = 'context-brain'`, config removed in `finally`), and spawn Claude with three layered tool restrictions: `--allowed-tools "mcp__context-brain__*"`, `--disallowed-tools` of all Claude built-ins (`CLAUDE_BUILTIN_TOOLS` in `src/chat/provider-commands.ts`: Bash/Read/Write/Edit/Glob/Grep/WebFetch/WebSearch/NotebookRead/NotebookEdit/TodoWrite/Task/Agent), and a system prompt (`CLAUDE_MCP_SYSTEM_PROMPT`) directing the model to use only the MCP namespace. The stream-json parser (`src/chat/stream-json-parser.ts`) enforces a fourth fence server-side: any `tool_use` whose name isn't `mcp__context-brain__*` becomes an error event rather than a `chat:tool_call`. Output format flips to `stream-json` + `--verbose` in this mode.
- **Stream-json parsing** — `parseStreamJsonLine()` consumes one NDJSON line from Claude's `--output-format stream-json` and yields a discriminated union (`text` / `tool_call` / `tool_result` / `final` / `error`). A single assistant message may carry multiple content blocks — the parser emits one event per block in order. The `result` envelope (`subtype: "success"`) carries the final authoritative text which is what gets persisted on the assistant message; intermediate `text` events are the streaming preview.
- **Tool-call persistence** — during an MCP chat turn, observed tool calls are collected and persisted in `conversationMessages.metadata.toolCalls` (capped at 50 per message) — `{id, name, input, resultContent?, isError?}`. Available for future UI features.
- **Mid-stream provider fallback** — the route tracks `lastProviderId` across `providerChain.execute` attempts. When the chain walks to a second provider after the first failed, it emits `chat:provider_changed` (answer equivalent) and resets `assistantContent` + captured tool calls so the persisted message doesn't mix outputs from two providers.
- **External MCP worker (standalone, for Claude Code outside this app)** — `src/mcp/server/mcp-worker.ts`'s `handleInitialize` resolves workspace configuration with a four-step precedence: (1) `params.collectionId` + `params.apiUrl`, (2) env `CB_COLLECTION_ID` + `CB_API_URL` (the primary external path — env vars are how users configure MCP servers in `~/.claude/settings.json`), (3) `params.repoPath` (legacy internal pool), (4) env `CB_WORKSPACE_ROOT` (legacy filesystem-only escape hatch). When (1)/(2) applies, `src/mcp/server/collection-resolver.ts` calls `GET {apiUrl}/api/collections/:id` to look up `sourcePath`. `grammarsDir` has its own precedence: params > env `GRAMMARS_DIR` > default `~/.context-brain/grammars`. See `docs/mcp-claude-code-setup.md` for user-facing instructions.
- **Index DB lookup** — `findIndexDb(workspaceRoot, collectionId?)` in `src/mcp/tools/index-db-resolver.ts`. When a `collectionId` is known, prefers the deterministic `~/.context-brain/indexes/<collectionId>.sqlite` so two repos sharing a basename never share an import graph; falls back to repo-local `./.context-brain/index.sqlite` then basename match. `find_references` and `get_dependencies` accept the collectionId through the tool registry so both internal-pool and external-worker paths open the right SQLite.
- **Frontend streaming segments** — `src/lib/stream-segments.ts` holds pure reducer helpers (`appendTextChunk` / `openToolCall` / `resolveToolCall` / `textOf`) that maintain a `StreamSegment[]` for the ordered interleaving of text and tool-call blocks during a streaming turn. Both `useChatStream` and `useAnswerStream` expose the array as `segments` alongside `streamingContent` (derived via `textOf`). `ToolCallChip` in `src/components/tool-call-chip.tsx` renders a collapsed name + status dot + input summary, expanding on click to reveal input JSON and tool result; the `mcp__context-brain__` prefix is stripped for display.
- **Collection PUT re-index** — changing `embeddingModel` or `chunkingConfig.strategy` resets all documents to `unprocessed` and returns `reindexRequired: true`; follow up with `POST /api/collections/:id/index/full`
- **Collection force delete** — `?force=true` signals workers to stop (cancel flag + lock release) before cascade-deleting; cleanup is best-effort; delete always proceeds
- **Conversation message streaming** — `POST /api/conversations/:id/messages` uses `reply.hijack()` to stream SSE directly: retrieves context via `getPipeline().search()`, sends `chat:sources`, spawns the CLI via `ProviderFallbackChain` (Claude → Ollama → Gemini), emits provider output as `chat:chunk` events (streaming lines for Ollama; extracted text from JSON for Claude/Gemini via `parseJsonProviderOutput`), persists both user and assistant messages, sends `chat:done`; partial responses are persisted on client disconnect
- **Conversational query rewriting** — `rewriteQuery()` in `src/retrieval/query-rewriter.ts`; on turns 2+ **and** when `config.queryExpansionEnabled` is true (server default from `QUERY_REWRITE_ENABLED` env; users can toggle per-request from the chat Settings panel), phi4-mini (5 s timeout) rewrites the user's follow-up into a standalone search query before `pipeline.search()`; the original message is still passed to `assemblePrompt()` unchanged; degrades silently to the original query on any Ollama failure
- **Client-side retrieval settings** — `useRetrievalSettings` in `src/hooks/use-retrieval-settings.ts` persists per-browser retrieval toggles (`topK`, `hydeEnabled`, `mmrEnabled`, `queryExpansionEnabled`, `bypassCache`) under localStorage key `cb:retrieval-settings:v1` and flows them through `contextConfig` in the request body to `/answer` and `/messages`. The `<ChatSettings>` component accepts a `surface: 'chat' | 'answer'` prop: `queryExpansionEnabled` is chat-only (the `/answer` route has no prior turns to condense), so the Ask AI panel hides that checkbox and omits the field from the request body

## Database

| Service | Port | Database |
|---------|------|----------|
| PostgreSQL | 54320 | `context_brain` |
| Redis | 56379 | — |

Connection: `postgres://postgres:postgres@localhost:54320/context_brain`

## Conventions

- **Timestamps**: UTC only (`TIMESTAMP WITH TIME ZONE`)
- **List endpoints**: always return `PaginatedResponse<T>` with `{ data, total, limit, offset }`
- **UUID validation**: done at route level before any DB query
- **Content changes**: calling `PATCH /api/documents/:id` with new content resets `status` to `unprocessed`
- **Cascade deletes**: collections delete cascades to documents → chunks
- **Chunking**: use `selectStrategy(filepath)` to pick strategy, then `chunkDocument(content, options)`
- **New singletons**: always add `reset*()` for tests — follow `resetConfig()` pattern

## What to Avoid

- Do **not** use `new Pool()` directly — use `getDb()` from `src/db/index.ts`
- Do **not** instantiate `GrammarLoader` directly in server/worker code — use `getGrammarLoader()` from `src/ingestion/chunking/code.chunker.ts`. Exception: MCP worker `handleInitialize` creates a per-workspace instance (`new GrammarLoader(grammarsDir)`) using the `grammarsDir` param, not `loadConfig()`, to support per-session scoping.
- Do **not** throw `Error` or `ZodError` directly — use `AppError` factories
- Do **not** use `Date.now()` for timestamps — use `new Date()` (matches PostgreSQL `TIMESTAMPTZ`)
- Do **not** hardcode ports — read from env vars or `.env`
- Do **not** create Redis connections with `new Redis()` for BullMQ — use `createRedisConnection()` from `src/lib/redis.ts`
- Do **not** read `OLLAMA_URL` directly from `process.env` — always use `loadConfig().OLLAMA_URL`
- Do **not** access `loadConfig().queues`, `loadConfig().worker`, or `loadConfig().sse` — use named exports `queueConfig`, `workerConfig`, `sseConfig`, etc. directly from `src/config.ts`
- Do **not** pass `db` itself as a table argument to Drizzle — always import table schemas from `src/db/schema.ts` (e.g. `db.select().from(documents)`)
- Do **not** call `getPipeline()` without first calling `setPipeline()` during app bootstrap — it throws `INTERNAL_ERROR`; use `resetPipeline()` in tests
- Do **not** open SQLite databases in MCP tool code without `{ readonly: true }` — the indexing worker is the sole writer
- Do **not** read file paths in MCP tools without calling `validatePath()` first — prevents directory traversal
- Do **not** call `loadConfig()` in MCP worker tool code — use params passed through `McpInitializeParams` (e.g. `grammarsDir`) instead

## API Routes

| Method | Path | Description |
|--------|------|-------------|
| GET | /api/health | Liveness |
| GET | /api/health/ready | Readiness (pg + redis health) |
| GET | /api/health/mcp-pool | MCP process pool stats `{available, busy, dead, waitQueueDepth, poolSize}` |
| POST | /mcp/:collectionId/rpc | MCP JSON-RPC gateway (registered only when `CLAUDE_MCP_ENABLED=true`). Body is MCP JSON-RPC; `X-MCP-Token` + `Mcp-Session-Id` headers required per the session rules above |
| POST | /api/collections | Create collection |
| GET | /api/collections | List collections (paginated) |
| GET | /api/collections/:id | Get collection |
| PUT | /api/collections/:id | Update collection; resets documents to `unprocessed` and returns `reindexRequired: true` when `embeddingModel` or `chunkingConfig.strategy` changes |
| DELETE | /api/collections/:id | Delete + cascade; `?force=true` cancels active indexing (cancel flag + lock release) before delete |
| GET | /api/collections/:id/stats | `{ totalDocuments, totalChunks, lastSyncedAt }` |
| POST | /api/collections/:id/documents | Create document |
| GET | /api/collections/:id/documents | List documents (filterable by `?status=`) |
| GET | /api/documents/:id | Get document |
| PATCH | /api/documents/:id | Update (resets status if content changes) |
| DELETE | /api/documents/:id | Delete document |
| GET | /api/documents/:id/chunks | List chunks (paginated) |
| POST | /api/collections/:id/index | Trigger incremental indexing (202 or 409 if locked) |
| POST | /api/collections/:id/index/full | Force full re-index |
| POST | /api/collections/:id/index/cancel | Cancel active indexing |
| GET | /api/collections/:id/index/status | Indexing status + doc counts |
| DELETE | /api/collections/:id/index/cache | Delete SQLite cache + re-queue |
| GET | /api/sse?collectionId=:id | Server-Sent Events stream (Redis PubSub) |
| POST | /api/collections/:id/search | Hybrid search (vector + FTS + rerank); returns `{results, totalCandidates, rerankerTier, cacheHit, latencyMs}` |
| POST | /api/collections/:id/answer | Single-shot RAG Q&A — no conversation history; body accepts optional `contextConfig` for retrieval tuning; streams SSE: `answer:chunk`, `answer:sources`, `answer:done`, `answer:error` |
| GET | /api/conversations | List conversations (paginated, filterable by `?collectionId=` and `?status=`) |
| POST | /api/conversations | Create conversation. Body: `{collectionId, title?}` |
| GET | /api/conversations/:id | Get conversation |
| DELETE | /api/conversations/:id | Delete conversation and all messages |
| GET | /api/conversations/:id/messages | List messages (paginated, ordered by createdAt) |
| POST | /api/conversations/:id/messages | Stream SSE directly (200): saves user msg → RAG search → `chat:sources` → provider response as `chat:chunk` → persists assistant msg → `chat:done` |

### Chat SSE Events (`POST /api/conversations/:id/messages`)

| Event | Payload fields | Description |
|-------|---------------|-------------|
| `chat:sources` | `conversationId, chunks[]` | Retrieved context chunks, emitted before streaming starts |
| `chat:chunk` | `conversationId, content` | Provider response text — streaming line (Ollama) or full extracted response (Claude/Gemini). In MCP mode, each streamed text block from Claude. |
| `chat:tool_call` | `conversationId, toolCallId, name, input` | Emitted when Claude invokes an MCP tool during a chat turn (only when `CLAUDE_MCP_ENABLED=true`). |
| `chat:tool_result` | `conversationId, toolCallId, content, isError` | Emitted when an MCP tool call returns. |
| `chat:provider_changed` | `conversationId, provider` | Emitted when the fallback chain walks mid-stream (e.g. Claude failed → Ollama). UI should discard any accumulated text / tool-call state from the previous provider. |
| `chat:done` | `conversationId, totalTokens` | Stream complete, both messages persisted |
| `chat:error` | `conversationId, error` | Error during retrieval or generation |

### Answer SSE Events (`POST /api/collections/:id/answer`)

| Event | Payload fields | Description |
|-------|---------------|-------------|
| `answer:chunk` | `collectionId, content` | Single token |
| `answer:tool_call` | `collectionId, toolCallId, name, input` | MCP tool invocation during an Ask AI turn (only when `CLAUDE_MCP_ENABLED=true`). |
| `answer:tool_result` | `collectionId, toolCallId, content, isError` | Result of an MCP tool call. |
| `answer:provider_changed` | `collectionId, provider` | Fallback chain walked mid-stream; UI should discard prior state. |
| `answer:sources` | `collectionId, chunks[], rerankerTier, cacheHit, latencyMs` | All context chunks (selected + pruned) + retrieval stats for parity with `/search` |
| `answer:done` | `collectionId, totalTokens` | Stream complete |
| `answer:error` | `collectionId, error, code` | Error |

## Scripts

Use `make` (canonical source) or `pnpm`:

```bash
make help           # Show all available Makefile targets
make dev            # tsx watch src/server.ts
make build          # tsc
make grammars       # Copy tree-sitter WASM grammars to GRAMMARS_DIR
make test           # vitest run
make lint           # tsc --noEmit (TypeScript check)
make db-generate    # drizzle-kit generate
make db-migrate     # drizzle-kit migrate
make docker-up      # docker compose up -d
make docker-down    # docker compose down
```

Frontend scripts (pnpm only — no Makefile targets yet):

```bash
pnpm dev:next       # next dev (frontend dev server, port 43000)
pnpm build:next     # next build
pnpm start:next     # next start (production)
pnpm test:frontend  # vitest --config vitest.frontend.config.ts (no DB required)
```

## Environment Variables

Critical vars (see `.env.example` for full list):

| Variable | Default | Description |
|----------|---------|-------------|
| `DATABASE_URL` | — | PostgreSQL connection string (required) |
| `REDIS_URL` | — | Redis connection string (required) |
| `PORT` | `41355` | API server port |
| `LOG_LEVEL` | `info` | Pino log level |
| `WORKSPACE_ROOT` | `/workspace` | Root directory for file walker |
| `INDEXES_DIR` | `~/.context-brain/indexes` | Directory for index storage |
| `GRAMMARS_DIR` | `~/.context-brain/grammars` | Directory for tree-sitter WASM grammars |
| `EMBEDDING_MODEL` | `nomic-embed-text-v2-moe` | Embedding model name |
| `OLLAMA_URL` | `http://host.docker.internal:11434` | Ollama API URL |
| `QUERY_REWRITE_MODEL` | `phi4-mini` | Ollama model for conversational query rewriting (turns 2+) |
| `RERANKER_URL` | `http://127.0.0.1:48080` | Reranker service URL |
| `EMBEDDING_DIMENSIONS` | `768` | Embedding vector dimensions (must match model) |
| `RERANKER_MAX_CHUNKS` | `200` | Max chunks sent to reranker sidecar per request |
| `RERANKER_TIER1_ENABLED` | `false` | Enable Tier-1 Nemotron sidecar reranker. Disabled by default since CPU inference is too slow for interactive search; enable only when running the sidecar on GPU |
| `RAG_CACHE_TTL_MS` | `3600000` | Retrieval cache TTL in milliseconds (0 = disabled) |
| `RAG_CACHE_MAX_QUERY_LENGTH` | `50000` | Max query length for cache key (chars) |
| `RAG_HYDE_ENABLED` | `false` | Enable HyDE query expansion by default (opt-in; model quality dependent) |
| `HYDE_MODEL` | `phi4-mini` | Ollama model used for generating hypothetical code snippets |
| `HYDE_TIMEOUT_MS` | `3000` | Timeout in ms for HyDE Ollama call; falls back to raw query on expiry |
| `MCP_POOL_SIZE` | `4` | Number of pre-warmed MCP workspace server processes |
| `MCP_MAX_WAITERS` | `100` | Max queued acquire calls when all pool processes are busy |
| `CLAUDE_MCP_ENABLED` | `false` | When true, register the MCP HTTP gateway at `POST /mcp/:collectionId/rpc` so Claude Code can call our workspace tools during a chat turn. Requires `MCP_GATEWAY_TOKEN_SECRET` to be set — `loadConfig()` refuses to boot otherwise |
| `MCP_GATEWAY_TOKEN_SECRET` | — | HMAC secret for per-turn gateway tokens. Required when `CLAUDE_MCP_ENABLED=true` |
| `MCP_GATEWAY_TOKEN_TTL_MS` | `300000` | How long a minted gateway token stays valid |
| `MCP_GATEWAY_SESSION_IDLE_MS` | `300000` | Gateway releases a pinned pool slot after this much silence on a session |
| `API_URL` | `http://localhost:41355` | Backend API URL for Next.js rewrites — server-side only, set in `.env.local` |

## Testing

Backend tests run against a real PostgreSQL instance. Set `DATABASE_URL` before running:

```bash
DATABASE_URL=postgres://postgres:postgres@localhost:54320/context_brain pnpm test
```

Frontend tests use jsdom and require no external services:

```bash
pnpm test:frontend
```

## Docker

```bash
make docker-up    # Start postgres + redis
make docker-down  # Stop containers
make docker-logs  # Follow container logs
```

See `make help` for all docker targets.
