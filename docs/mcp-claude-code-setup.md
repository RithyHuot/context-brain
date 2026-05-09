# MCP Setup for Claude Code (and other MCP-speaking CLIs)

This guide wires the Context Brain MCP worker into your own Claude Code (or any MCP-capable client) so it can call our AST-aware symbol, import-graph, and context tools against an indexed collection.

**One MCP server entry per Context Brain collection.** A collection ID points at a specific repo (via its `sourcePath`) and its own SQLite import graph. Configuring separate entries per collection gives you per-repo isolation in Claude Code for free: the tools are namespaced by server name (`mcp__context-brain-backend__find_symbol` vs `mcp__context-brain-frontend__find_symbol`), so the model picks the right scope from the name and cannot accidentally query repo A while answering a question about repo B.

## What You Get

| Tool | What it does |
|---|---|
| `find_symbol` | Search for a function, class, or variable across the workspace |
| `chunk_file` | Split a file into semantic chunks using AST-aware boundaries |
| `expand_graph` | Expand the AST context around a matched line range (enclosing function/class) |
| `go_to_definition` | Jump to the definition of a symbol using tree-sitter queries |
| `find_references` | Find all files that import a given module (via the SQLite import graph) |
| `get_dependencies` | Trace a module's transitive import dependencies up to depth 3 |
| `map_reduce_context` | Summarize large files or directories via parallel Ollama calls |
| `workspace_info` | Inspect the workspace root, detected language, and project manifest |

## Prerequisites

1. **Context Brain API running** — the worker resolves collection metadata by calling the API at `CB_API_URL`. Start with `make dev` or `make docker-api`.
2. **Workspace indexed** — the collection you're pointing at must have been indexed (`POST /api/collections/:id/index`) so the import-graph tools have data.
3. **Tree-sitter grammars installed** — `make grammars` (or `pnpm grammars`). The `postinstall` hook runs this on a fresh `pnpm install`.
4. **Context Brain built** — `make build` to produce `dist/mcp/server/mcp-worker.js`. This is the script Claude Code will exec.

## Finding your collection ID

List your collections:

```bash
curl -s http://localhost:41355/api/collections | jq '.data[] | {id, name, sourcePath}'
```

Copy the UUID of the collection you want Claude Code to use. You'll paste it into the `CB_COLLECTION_ID` env var below.

## Configuration

Add one entry per collection to your `.claude/settings.json` (project-level) or `~/.claude/settings.json` (user-level):

```json
{
  "mcpServers": {
    "context-brain-backend": {
      "type": "stdio",
      "command": "node",
      "args": ["/absolute/path/to/context-brain/dist/mcp/server/mcp-worker.js"],
      "env": {
        "CB_COLLECTION_ID": "11111111-1111-1111-1111-111111111111",
        "CB_API_URL": "http://localhost:41355",
        "GRAMMARS_DIR": "/absolute/path/to/context-brain/grammars"
      }
    },
    "context-brain-frontend": {
      "type": "stdio",
      "command": "node",
      "args": ["/absolute/path/to/context-brain/dist/mcp/server/mcp-worker.js"],
      "env": {
        "CB_COLLECTION_ID": "22222222-2222-2222-2222-222222222222",
        "CB_API_URL": "http://localhost:41355",
        "GRAMMARS_DIR": "/absolute/path/to/context-brain/grammars"
      }
    }
  }
}
```

Replace `/absolute/path/to/context-brain` with your local clone path and the `CB_COLLECTION_ID` UUIDs with your own.

### Required env vars

| Variable | Purpose |
|---|---|
| `CB_COLLECTION_ID` | The collection UUID. The worker calls `GET ${CB_API_URL}/api/collections/${CB_COLLECTION_ID}` on init to resolve its `sourcePath`. |
| `CB_API_URL` | Base URL of the Context Brain API (defaults to `http://localhost:41355`). |

### Optional env vars

| Variable | Default | Purpose |
|---|---|---|
| `GRAMMARS_DIR` | `~/.context-brain/grammars` | Where the tree-sitter WASM grammars live. |

## Isolation between collections

Each server entry in `settings.json` is a separate MCP namespace in Claude Code. Tool names become `mcp__<server-name>__<tool>`, so:

- `context-brain-backend` exposes `mcp__context-brain-backend__find_symbol`, etc.
- `context-brain-frontend` exposes `mcp__context-brain-frontend__find_symbol`, etc.

The model picks a server by name when deciding which tool to call. Two invariants keep your repos from polluting each other:

1. **Each worker process resolves `sourcePath` from its own `CB_COLLECTION_ID`.** Workspace roots come from the API, not from anything the MCP client provides. A worker pinned to collection A cannot touch collection B's tree.
2. **The SQLite index path is keyed by collection ID.** `find_references` and `get_dependencies` open `~/.context-brain/indexes/<CB_COLLECTION_ID>.sqlite` — deterministic, so two repos named `api` (a common collision) never share an import graph.

Path validation (`validatePath`) is enforced on every tool call against the session's workspace root, so even a malicious tool input containing `../` gets rejected server-side.

## Verifying the Connection

After saving your settings, restart Claude Code (or use its MCP reload). You should see both `context-brain-backend` and `context-brain-frontend` in the MCP panel.

Test with prompts like:

> "Use mcp__context-brain-backend__find_symbol to locate the `handleAuth` function"

> "Use mcp__context-brain-frontend__get_dependencies on src/app.tsx, depth 2"

If the tools appear in Claude's available list and return data, the connection is working.

## Initialization Handshake

When Claude Code connects, the worker reads `CB_COLLECTION_ID` + `CB_API_URL` from its env, then fetches `GET {CB_API_URL}/api/collections/{CB_COLLECTION_ID}` to resolve the collection's `sourcePath`. The response goes out as:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "repoPath": "/absolute/path/to/your/workspace",
    "grammarsDir": "/absolute/path/to/grammars",
    "collectionId": "11111111-1111-1111-1111-111111111111",
    "language": "typescript",
    "manifest": { "name": "your-repo" }
  }
}
```

If neither `CB_COLLECTION_ID`/`CB_API_URL` (primary), nor `CB_WORKSPACE_ROOT` (legacy filesystem-only fallback), nor programmatic `params.collectionId`/`params.repoPath` (used by the internal HTTP gateway) are provided, initialize fails with an error pointing back at this doc.

### Legacy filesystem-only setup (no API)

If you want to point at a filesystem path without running the Context Brain API at all, set `CB_WORKSPACE_ROOT` instead. The import-graph tools will fall back to `basename`-matching in `~/.context-brain/indexes/`, which is ambiguous when two repos share a directory name — prefer the collection-ID-based setup above.

```json
{
  "mcpServers": {
    "context-brain-local": {
      "type": "stdio",
      "command": "node",
      "args": ["/absolute/path/to/context-brain/dist/mcp/server/mcp-worker.js"],
      "env": {
        "CB_WORKSPACE_ROOT": "/absolute/path/to/your/workspace"
      }
    }
  }
}
```

## Grammars Directory

Tree-sitter grammars (`.wasm` files) must be available at `GRAMMARS_DIR`. The default is `~/.context-brain/grammars`.

Populate it once:

```bash
# From the context-brain repo root:
pnpm grammars     # or: make grammars
```

Supported languages today: TypeScript, JavaScript, Python, Go, Rust, Java, C, C++, C#, Ruby, PHP.

To add a new language, install the corresponding `tree-sitter-<lang>` npm package and re-run `pnpm grammars`.

## Path Validation

All file paths passed to MCP tools are validated against the collection's workspace root. The worker rejects:

- Absolute paths outside the workspace root
- `../` directory traversal
- Null bytes in paths
- Empty paths

This is enforced server-side — no client-side filtering needed.

## Import Graph Availability

`find_references` and `get_dependencies` read from the collection's SQLite import graph:

```
~/.context-brain/indexes/<CB_COLLECTION_ID>.sqlite
```

If the file is missing (collection not yet indexed, or indexing failed), these tools return empty results instead of erroring.

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Tools don't appear in Claude Code | MCP server path wrong, or `dist/` missing | Check the path in `settings.json`; run `make build` |
| `MCP worker missing workspace configuration` on init | `CB_COLLECTION_ID`/`CB_API_URL` unset and no `CB_WORKSPACE_ROOT` fallback | Add them to the `env` block of the server entry |
| `Failed to reach Context Brain API at ...` | API not running, or `CB_API_URL` wrong | Start the server (`make dev`) or correct the URL |
| `Collection ... not found` | Wrong UUID in `CB_COLLECTION_ID` | Run `curl .../api/collections` and pick a real ID |
| `Collection ... has no sourcePath` | Collection was created without a `sourcePath` | `PATCH /api/collections/<id>` to set one |
| `grammar not found` errors | Grammars not installed | Run `pnpm grammars` |
| `find_references` returns empty | Import graph not built for this collection | Trigger indexing: `POST /api/collections/<id>/index` |
| `Cannot read file` errors | Tool was given a path outside the workspace root | Paths must be relative to the workspace root (or absolute within it) |
| Wrong repo's data returned | `CB_COLLECTION_ID` points at the wrong collection | Double-check the UUID against `GET /api/collections` |
