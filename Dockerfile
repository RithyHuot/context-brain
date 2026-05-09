FROM node:22-slim AS base

# git is required by the worker for commit-count population during discovery (§2.1).
# python3, make, g++ are needed to build native modules (better-sqlite3, sqlite-vec).
# curl is used for health checks.
RUN apt-get update && apt-get install -y --no-install-recommends \
    git python3 make g++ curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# ── Dependencies ────────────────────────────────────────────────────────────────
COPY package.json pnpm-lock.yaml ./
RUN corepack enable && pnpm install --frozen-lockfile

# ── Tree-sitter grammars ────────────────────────────────────────────────────────
# Grammar WASM files are generated from node_modules by the postinstall hook.
# The GRAMMARS_DIR env var tells the MCP pool and worker where to load them from.
ENV GRAMMARS_DIR=/app/grammars
RUN node scripts/copy-grammars.js

# ── Source + build ──────────────────────────────────────────────────────────────
COPY . .
# Build backend (tsc → dist/) then frontend (next build → .next/)
RUN pnpm build && pnpm build:next

# ── Entrypoint ──────────────────────────────────────────────────────────────────
COPY scripts/entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

EXPOSE 1355 3000

ENTRYPOINT ["/entrypoint.sh"]

# Default: start the Fastify API server.
# Worker service overrides with: command: ["worker"]
# Frontend service overrides with: command: ["next"]
CMD ["server"]
