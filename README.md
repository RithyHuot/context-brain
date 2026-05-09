# Context Brain

A self-hosted, privacy-first RAG platform for developers who want to chat with their codebase. Point it at a local repository, index every file with AST-aware chunking, then ask questions in natural language and get answers grounded in your actual code.

Everything runs locally in Docker. Embeddings never leave your network. No cloud API keys for search or embedding. Generation uses your existing Claude CLI or local Ollama models.

---

## Executive Summary

General-purpose LLMs don't know your codebase. Pasting files into a chat window doesn't scale. Existing RAG tools either require cloud uploads (privacy risk) or treat code as plain text, missing the structure that makes retrieved context useful.

Context Brain combines three capabilities that no single tool provides together:

1. **AST-aware indexing** — Tree-sitter parses each file into semantic units (functions, classes, interfaces). Retrieved context prefers whole semantic units over arbitrary text fragments; oversized functions are subdivided along inner statements and the partial slices are flagged in chunk metadata.
2. **Hybrid retrieval** — Vector search finds semantically similar code; full-text search finds exact symbol names. Reciprocal Rank Fusion, cross-encoder reranking, and MMR diversity combine both signals for high-precision results.
3. **Local-first generation** — Shells out to `claude` or `ollama` CLI binaries. No API key management. Works fully offline with Ollama.

---

## Features

### Ingestion

| Feature | What It Does | Why It Matters |
|---|---|---|
| **AST-aware chunking** | Tree-sitter splits code on semantic boundaries (functions, classes, interfaces, test blocks); oversized nodes are subdivided along inner statements, with line-based fallback for pathological leaves | Small/medium functions land as a single chunk; very large functions split along statement boundaries and the fragments are tagged `partial: true` so retrieval and the UI can treat them accordingly |
| **Chunk summarization** | phi4-mini generates a 1-2 sentence summary prepended to each chunk before embedding | Embeddings capture semantic intent, not just syntax. `handleAuth()` matches queries for "authentication" and "JWT validation" |
| **Incremental indexing** | SHA-256 hashes skip unchanged files on re-index | A 10K-file repo with 5 changed files processes only those 5 |
| **Background pipeline** | BullMQ queues with retry, dead-letter, and orphan recovery | Indexing never blocks the UI; failed jobs retry 3× then surface as errors |
| **Import graph** | `import`/`require`/`from` edges stored in SQLite per-repo | Cross-file "who calls this?" and "what does this depend on?" without grep |

### Retrieval

| Feature | What It Does | Why It Matters |
|---|---|---|
| **Hybrid search (RRF)** | Vector similarity + full-text search merged via Reciprocal Rank Fusion (K=60) | Vector search finds semantically related code; FTS finds exact symbol names. Neither alone is sufficient |
| **3-tier reranker** | Nemotron sidecar (opt-in, GPU) → in-process MiniLM → unranked passthrough | Reranking boosts precision dramatically; the 3-tier fallback means search never fails if the reranker is down |
| **MMR diversity** | Maximal Marginal Relevance (λ=0.7) after reranking | Prevents top-5 results all being from the same file |
| **Heuristic boosts** | Keyword (1.5×), recency (1.2×), commit frequency (1.1×) | Exact symbol matches and recently modified files score higher |
| **HyDE expansion** | Generates a hypothetical code snippet to use as the embedding query | Improves recall for queries phrased as questions rather than symbol names (opt-in) |
| **Retrieval cache** | Redis cache keyed by SHA-256 of query inputs (1h TTL) | Identical queries in iterative chat skip the entire retrieval pipeline |

### Generation

| Feature | What It Does | Why It Matters |
|---|---|---|
| **CLI passthru** | Shells out to `claude` / `ollama` / `gemini` CLI binaries | No API key management; works offline with Ollama; leverages existing CLI installations |
| **U-shaped prompt assembly** | Most important context at the top and bottom of the prompt | LLMs pay most attention to prompt edges; this layout puts the question and highest-value chunks in the attention sweet spots |
| **Knapsack context selection** | Greedy selection by value density (score × compressionRatio / tokens) | Maximizes information value within the token budget |
| **Streamed SSE responses** | LLM output streamed token-by-token via Server-Sent Events | Users see the answer forming in real time |
| **Provider fallback chain** | Claude → Ollama → Gemini with circuit breaker | Automatic failover; circuit breaker opens after 3 consecutive failures |
| **Conversational rewriting** | phi4-mini rewrites follow-up queries into standalone search queries | Multi-turn chat retrieves context relevant to the follow-up, not just the original question |

### Code Intelligence (MCP)

| Feature | What It Does | Why It Matters |
|---|---|---|
| **MCP tool server** | Pre-warmed pool of 4 worker processes exposing 8 workspace tools | Chat agents can navigate code — jump to definitions, trace imports, expand context — beyond what text search provides |
| **AST-aware tools** | `chunk_file`, `expand_graph`, `go_to_definition` use tree-sitter | Structurally meaningful results; regex fallback for unsupported languages |
| **Import graph tools** | `find_references`, `get_dependencies` query the SQLite import graph | Answers "who calls this?" and "what does this depend on?" in milliseconds |
| **Claude MCP gateway (opt-in)** | With `CLAUDE_MCP_ENABLED=true`, Chat/Ask AI spawns Claude in a sandbox where its only tools are the 8 MCP tools scoped to the current collection — Claude's built-ins (`Read`, `Bash`, `Grep`, `WebFetch`…) are hard-disabled so answers stay grounded in the indexed graph | The model sees what the indexing pipeline sees, not whatever happens to be on disk — keeps answers reproducible and prevents directory traversal into sibling collections. See `docs/mcp-claude-code-setup.md` for wiring your own Claude Code to the same tools |

---

## System Diagrams

### Architecture

```
[ User Browser ]
      │ HTTP / SSE
      ▼
[ Next.js Frontend ]   (port 43000)
      │ API rewrites /api/* →
      ▼
[ Fastify API ]        (port 41355)
      │               │               │
      ▼               ▼               ▼
[ PostgreSQL    ] [ Redis 7    ] [ MCP Pool x4  ]
  pgvector HNSW    Queue+Cache    stdio workers
                       │
                       ▼
              [ BullMQ Worker ]
              Indexing + Embedding
                       │
              ┌────────┴────────┐
              ▼                 ▼
        [ /workspace ]    [ Ollama ]
          (read-only)   Embeddings + LLM
```

### Indexing Data Flow

```mermaid
flowchart LR
    A[Local Repository\nor Uploaded Doc] --> B[Discovery Job\nSHA-256 diff]
    B --> C[Tree-Sitter Chunking\nAST-aware splits]
    C --> D[Optional Summarization\nphi4-mini condensation]
    D --> E[Embedding\nnomic-embed-text-v2-moe 768d]
    E --> F[(PostgreSQL\npgvector + tsvector)]
    B --> G[(SQLite\nFTS5 + import_edges)]
```

### Retrieval Pipeline

```mermaid
flowchart TD
    Q[User Query] --> HY{HyDE enabled?}
    HY -- yes --> H[Hypothetical snippet\nvia phi4-mini]
    HY -- no --> EMB
    H --> EMB[Embed query]
    Q --> FTS[Full-text search\ntsvector]
    EMB --> VS[Vector search\ncosine similarity]
    VS --> RRF[RRF Merge K=60]
    FTS --> RRF
    RRF --> RR[3-tier Reranker\nNemotron→MiniLM→pass]
    RR --> MMR[MMR Diversity λ=0.7]
    MMR --> B[Heuristic Boosts\nkeyword×1.5 recency×1.2 freq×1.1]
    B --> D[Dedup + Token Budget]
    D --> CACHE{Cache hit?}
    CACHE -- yes --> OUT[Results]
    CACHE -- no --> D
    D --> OUT
```

### Chat / Generation Flow

```mermaid
sequenceDiagram
    participant Browser
    participant API
    participant Pipeline
    participant CLI

    Browser->>API: POST /conversations/:id/messages
    API->>Pipeline: rewriteQuery() if turn 2+
    Pipeline-->>API: rewritten query
    API->>Pipeline: pipeline.search()
    Pipeline-->>API: ranked context chunks
    API->>Browser: SSE: chat:sources
    API->>CLI: spawn claude/ollama/gemini
    loop streaming
        CLI-->>API: stdout line
        API->>Browser: SSE: chat:chunk
    end
    CLI-->>API: exit 0
    API->>Browser: SSE: chat:done
    API->>API: persist messages to DB
```

### MCP Code Intelligence Flow

```
Claude Code / Chat Agent
        │ JSON-RPC stdio
        ▼
[ McpPool — 4 pre-warmed workers ]
        │ acquire() → initialize(repoPath, grammarsDir)
        ▼
[ McpWorkerHandler ]
        │
   ┌────┴─────────────────────────────────────┐
   │  find_symbol    ← regex search           │
   │  chunk_file     ← tree-sitter AST        │
   │  expand_graph   ← AST enclosing node     │
   │  go_to_definition ← tree-sitter queries  │
   │  find_references  ← SQLite import_edges  │
   │  get_dependencies ← BFS import graph     │
   │  map_reduce_context ← Ollama summarize   │
   │  workspace_info   ← manifest detection   │
   └──────────────────────────────────────────┘
        │ release() → reset notification
        ▼
[ Pool slot returned for next caller ]
```

---

## Stack

| Layer | Technology |
|---|---|
| Frontend | Next.js 16 (App Router) · React 19 · Tailwind CSS 4 · TanStack Query v5 |
| API | Fastify 5 · TypeScript (NodeNext) · Node.js 22 |
| Database | PostgreSQL 16 + pgvector (HNSW cosine index) |
| Cache / Queue | Redis 7 · BullMQ 5 |
| ORM | Drizzle ORM + drizzle-kit |
| Embeddings | Ollama (`nomic-embed-text-v2-moe`, 768d) + HuggingFace fallback |
| Generation | Claude CLI · Ollama CLI · Gemini CLI (passthru, no API keys) |
| Code Analysis | web-tree-sitter (WASM) · 11 language grammars |
| Reranker | Nemotron sidecar (FastAPI + PyTorch) · in-process MiniLM fallback |
| Testing | Vitest · real PostgreSQL integration tests |
| Package Manager | pnpm 9+ |

---

## Quick Start

### Local development

```bash
# 1. Install dependencies (copies tree-sitter grammars automatically)
pnpm install

# 2. Configure environment
cp .env.example .env
# Edit WORKSPACE_ROOT, OLLAMA_URL if needed

# 3. Start PostgreSQL + Redis
make docker-up

# 4. Run migrations
make db-migrate

# 5. Start API + frontend
make dev-all
# API: http://localhost:41355
# Frontend: http://localhost:43000

# 6. Start the BullMQ worker (separate terminal — required for indexing)
make worker
```

> **Note:** The worker process (`make worker`) must be running for indexing to work. Without it, index jobs queue up in Redis but are never processed — clicking "Index" in the UI will appear to do nothing.

### Docker (full stack)

```bash
# Set your workspace path
export WORKSPACE_ROOT=/path/to/your/code

# Start all services (postgres, redis, api, worker; reranker is opt-in — see below)
make docker-stack

# Tail logs
make docker-stack-logs
```

The API runs on port `41355`. Point the frontend at it by setting `API_URL=http://localhost:41355` in `.env.local`.

---

## API Routes

| Method | Path | Description |
|---|---|---|
| GET | `/api/health` | Liveness |
| GET | `/api/health/ready` | Readiness (pg + redis + ollama) |
| GET | `/api/health/mcp-pool` | MCP pool stats `{available, busy, dead, waitQueueDepth, poolSize}` |
| POST | `/api/collections` | Create collection |
| GET | `/api/collections` | List collections (paginated) |
| GET/PUT/DELETE | `/api/collections/:id` | Get / update / delete |
| GET | `/api/collections/:id/stats` | `{totalDocuments, totalChunks, lastSyncedAt}` |
| POST | `/api/collections/:id/documents` | Upload document |
| GET | `/api/collections/:id/documents` | List documents (`?status=`) |
| GET/PATCH/DELETE | `/api/documents/:id` | Get / update / delete |
| GET | `/api/documents/:id/chunks` | List chunks (paginated) |
| POST | `/api/collections/:id/index` | Trigger incremental index (202 / 409 if locked) |
| POST | `/api/collections/:id/index/full` | Force full re-index |
| POST | `/api/collections/:id/index/cancel` | Cancel active indexing |
| GET | `/api/collections/:id/index/status` | Indexing status + doc counts |
| DELETE | `/api/collections/:id/index/cache` | Delete SQLite cache + re-queue |
| GET | `/api/sse?collectionId=:id` | Server-Sent Events (indexing progress + chat events) |
| POST | `/api/collections/:id/search` | Hybrid search |
| POST | `/api/collections/:id/answer` | Single-shot RAG Q&A (SSE stream) |
| GET/POST/DELETE | `/api/conversations` | List / create / delete conversations |
| GET | `/api/conversations/:id/messages` | List messages |
| POST | `/api/conversations/:id/messages` | Send message (SSE stream) |

---

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `DATABASE_URL` | — | PostgreSQL connection string (required) |
| `REDIS_URL` | — | Redis connection string (required) |
| `PORT` | `41355` | API server port |
| `LOG_LEVEL` | `info` | Pino log level |
| `WORKSPACE_ROOT` | `/workspace` | Root directory for file walker |
| `INDEXES_DIR` | `~/.context-brain/indexes` | Per-repo SQLite index directory |
| `GRAMMARS_DIR` | `~/.context-brain/grammars` | Tree-sitter WASM grammars directory |
| `API_URL` | `http://localhost:41355` | Backend URL used by Next.js rewrites (set in `.env.local`) |
| `OLLAMA_URL` | `http://host.docker.internal:11434` | Ollama API base URL |
| `EMBEDDING_MODEL` | `nomic-embed-text-v2-moe` | Embedding model name |
| `EMBEDDING_DIMENSIONS` | `768` | Vector dimensions (must match model) |
| `RERANKER_URL` | `http://127.0.0.1:48080` | Reranker sidecar URL |
| `RERANKER_MAX_CHUNKS` | `200` | Max chunks sent to the reranker per request |
| `RERANKER_TIER1_ENABLED` | `false` | Enable the Nemotron sidecar tier. Off by default — CPU inference is too slow for interactive search; enable only with GPU |
| `RAG_HYDE_ENABLED` | `false` | Enable HyDE query expansion (opt-in) |
| `HYDE_MODEL` | `phi4-mini` | Model for hypothetical snippet generation |
| `HYDE_TIMEOUT_MS` | `3000` | HyDE timeout; falls back to raw query on expiry |
| `QUERY_REWRITE_ENABLED` | `true` | Rewrite follow-up queries for multi-turn retrieval |
| `QUERY_REWRITE_MODEL` | `phi4-mini` | Model for conversational query rewriting |
| `RAG_CACHE_TTL_MS` | `3600000` | Retrieval cache TTL (0 = disabled) |
| `RAG_CACHE_MAX_QUERY_LENGTH` | `50000` | Max query length (chars) allowed in the cache key |
| `MCP_POOL_SIZE` | `4` | Pre-warmed MCP worker processes |
| `MCP_MAX_WAITERS` | `100` | Max queued MCP acquire calls |
| `CLAUDE_CLI_PATH` | — | Absolute path to the `claude` binary. Only needed when it isn't on the server's `PATH` |
| `OLLAMA_CLI_PATH` | — | Absolute path to the `ollama` binary. Only needed when it isn't on the server's `PATH` |
| `GEMINI_CLI_PATH` | — | Absolute path to the `gemini` binary. Only needed when it isn't on the server's `PATH` |
| `CHAT_CLI_TTY_WRAP` | `auto` | `auto` / `always` / `never`. Wraps provider CLIs with `script` for TTY emulation. `auto` enables only when the server has a controlling TTY; set `never` if you see `script: tcgetattr/ioctl: Operation not supported on socket` (launchd, systemd, Docker, IDE launches) |

See `.env.example` for the full list including optional CLI path overrides.

### Chat CLI providers

Generation shells out to local CLIs in this order: **Claude → Ollama → Gemini**. Binaries are resolved **per request** via `which` (or the `*_CLI_PATH` overrides above), so installing a CLI or setting an override takes effect on the next chat request without restarting the server.

If none are reachable, `POST /api/conversations/:id/messages` returns `NO_LLM_PROVIDER` with the install commands inline:

| Provider | Install |
|---|---|
| Claude | `npm install -g @anthropic-ai/claude-code` |
| Ollama | <https://ollama.com/download> |
| Gemini | `npm install -g @google/gemini-cli` |

Common cause of "no provider" errors: the server is started by launchctl / systemd / an IDE that didn't source your shell profile, so `nvm` / `brew` / `volta` paths aren't on `PATH`. Either fix the launch environment or set `CLAUDE_CLI_PATH` (etc.) to an absolute path.

---

## Makefile Reference

```bash
make help            # Show all available commands

# Development
make dev             # Fastify API with hot reload (port 41355)
make dev-next        # Next.js frontend with hot reload (port 43000)
make dev-all         # Both servers concurrently
make worker          # BullMQ worker process

# Build
make build           # tsc → dist/  (backend)
make build-next      # next build   (frontend)
make build-all       # Both

# Testing
make test            # Backend tests (requires PostgreSQL)
make test-frontend   # Frontend tests (no DB needed)
make test-all        # All tests
make lint            # TypeScript type check (backend + frontend)

# Database
make db-generate     # Generate migration files from schema
make db-migrate      # Apply pending migrations
make db-push         # Sync schema without migrations (dev)

# Docker — infrastructure
make docker-up              # Start postgres + redis
make docker-up-reranker     # Start postgres + redis + Nemotron reranker sidecar (opt-in, GPU recommended)
make docker-down            # Stop containers
make docker-logs            # Follow all container logs

# Docker — application
make docker-build    # Build api + worker images
make docker-stack    # Start all 5 services
make docker-stack-logs  # Follow api + worker logs

# Other
make grammars        # Copy tree-sitter WASM grammars
make clean           # Remove dist/ and .next/
```

---

## Testing

Backend tests run against a dedicated `context_brain_test` database — a guard in
`tests/helpers/guard-test-db.ts` refuses to run if the database name doesn't look
like a test DB (several suites truncate core tables). The easiest path:

```bash
make db-create-test   # one-time: creates context_brain_test and runs migrations
make test             # runs vitest against the test DB
```

Or set the DSN yourself:

```bash
DATABASE_URL=postgres://postgres:postgres@localhost:54320/context_brain_test pnpm test
```

Frontend tests use jsdom (no external services required):

```bash
pnpm test:frontend
```

---

## MCP Integration with Claude Code

Context Brain exposes its code intelligence tools as an MCP server that Claude Code can use directly. See [`docs/mcp-claude-code-setup.md`](docs/mcp-claude-code-setup.md) for setup instructions.

---

## Docker Services

| Service | Port | Purpose |
|---|---|---|
| `postgres` | `54320` | PostgreSQL 16 + pgvector |
| `redis` | `56379` | Redis 7 (queue + cache + pub/sub) |
| `reranker` | `48080` (localhost only) | Nemotron cross-encoder reranker |
| `api` | `41355` | Fastify API + MCP pool |
| `worker` | — | BullMQ indexing + embedding worker |

Default connection: `postgres://postgres:postgres@localhost:54320/context_brain`
