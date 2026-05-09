# Contributing to Context Brain

Thanks for your interest in contributing. This document covers what you need to get a working dev environment and what we expect from pull requests.

## Prerequisites

- **Node.js** 22 or newer
- **pnpm** 9 or newer
- **Docker** with Docker Compose (for Postgres + Redis)
- **Ollama** running locally with the embedding model pulled (`ollama pull nomic-embed-text-v2-moe`)
- One of the chat CLIs on your `PATH`: `claude`, `ollama`, or `gemini`

## Getting started

```bash
# Clone and enter the repo
git clone <your-fork-url>
cd context-brain

# Install JS dependencies (also copies tree-sitter WASM grammars)
pnpm install

# Bring up Postgres + Redis
make docker-up

# Copy the env template and edit values for your machine
cp .env.example .env

# Run database migrations
make db-migrate

# Start the API server
make dev

# In a second terminal, start the worker
pnpm worker

# In a third terminal, start the Next.js frontend (optional)
pnpm dev:next
```

The API will be on `http://localhost:41355` and the frontend on `http://localhost:43000`. See `README.md` for a feature tour and `CLAUDE.md` for architectural detail.

## Tests

```bash
# Backend tests need a running Postgres
DATABASE_URL=postgres://postgres:postgres@localhost:54320/context_brain pnpm test

# Frontend tests run against jsdom and need no services
pnpm test:frontend

# TypeScript check (src + tests)
pnpm lint
```

Please add tests for behavior you change. Test the unhappy paths too — failures, malformed input, edge cases.

## Pull requests

- Keep PRs focused. One logical change per PR is easier to review than several.
- Follow the existing code style. The project uses `tsc --noEmit` as its lint; there is no Prettier or ESLint config to fight with — match what's already there.
- Write commit messages in imperative mood that name the thing changed. "add HyDE timeout config" beats "update retrieval".
- Don't commit generated files, build artifacts, or anything inside `.env`.
- If your change touches the API surface, update `README.md` and/or `CLAUDE.md` so the documentation stays in sync.

## Reporting bugs

Open an issue with: what you expected, what happened instead, and the smallest steps that reproduce it. Include relevant log output and your environment (OS, Node version, Ollama version).

## Reporting security issues

Please do not open a public issue for security vulnerabilities. See `SECURITY.md` for the disclosure process.

## Code of conduct

Participation in this project is governed by `CODE_OF_CONDUCT.md`.
