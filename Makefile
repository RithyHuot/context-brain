.PHONY: help install grammars dev dev-next dev-all build build-next build-all start start-next worker \
        test test-frontend test-all test-watch lint \
        db-generate db-migrate db-push \
        docker-up docker-down docker-logs docker-reset docker-build docker-api docker-worker \
        clean

# Defaults
DATABASE_URL      ?= postgres://postgres:postgres@localhost:54320/context_brain
REDIS_URL         ?= redis://localhost:56379
# Dedicated test DB — must be a separate database, since test suites truncate core tables.
# The tests/helpers/guard-test-db.ts vitest setup refuses to run if the DB name doesn't look like a test DB.
TEST_DATABASE_URL ?= postgres://postgres:postgres@localhost:54320/context_brain_test
export DATABASE_URL
export REDIS_URL

# ── Help ──────────────────────────────────────────────────────────────────────

help: ## Show this help
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | sort | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-18s\033[0m %s\n", $$1, $$2}'

# ── Dependencies ──────────────────────────────────────────────────────────────

install: ## Install dependencies (postinstall copies tree-sitter grammars automatically)
	pnpm install

grammars: ## Copy tree-sitter WASM grammars to GRAMMARS_DIR (~/.context-brain/grammars)
	pnpm grammars

# ── Development ───────────────────────────────────────────────────────────────

dev: ## Start Fastify API dev server with hot reload (port 41355)
	pnpm dev

dev-next: ## Start Next.js frontend dev server (port 43000)
	pnpm dev:next

dev-all: ## Start both API and frontend dev servers concurrently
	pnpm exec concurrently --names "api,next" --prefix-colors "cyan,magenta" \
		"pnpm dev" "pnpm dev:next"

# ── Build ─────────────────────────────────────────────────────────────────────

build: ## Build Fastify API for production (tsc → dist/)
	pnpm build

build-next: ## Build Next.js frontend for production
	pnpm build:next

build-all: ## Build both API and frontend
	pnpm build && pnpm build:next

# ── Start (production) ────────────────────────────────────────────────────────

start: ## Start production Fastify API server
	pnpm start

start-next: ## Start production Next.js frontend server
	pnpm start:next

worker: ## Start BullMQ worker process
	pnpm worker

# ── Testing ───────────────────────────────────────────────────────────────────

test: ## Run backend tests (targets $(TEST_DATABASE_URL) — guard refuses non-test DBs)
	DATABASE_URL=$(TEST_DATABASE_URL) pnpm test

test-frontend: ## Run frontend tests (no external services required)
	pnpm test:frontend

test-all: ## Run all tests
	DATABASE_URL=$(TEST_DATABASE_URL) pnpm test && pnpm test:frontend

test-watch: ## Run backend tests in watch mode
	DATABASE_URL=$(TEST_DATABASE_URL) pnpm test:watch

db-create-test: ## Create the dedicated test database + run migrations
	PGPASSWORD=postgres psql -h 127.0.0.1 -p 54320 -U postgres -c "CREATE DATABASE context_brain_test;" || true
	DATABASE_URL=$(TEST_DATABASE_URL) pnpm db:migrate

# ── Lint ──────────────────────────────────────────────────────────────────────

lint: ## TypeScript type check (backend + frontend)
	pnpm lint && pnpm exec tsc --project tsconfig.app.json --noEmit

# ── Database ──────────────────────────────────────────────────────────────────

db-generate: ## Generate migration files from schema changes
	pnpm db:generate

db-migrate: ## Apply pending migrations to the database
	pnpm db:migrate

db-push: ## Sync schema to database without migration files (dev only)
	pnpm db:push

# ── Docker — infrastructure ───────────────────────────────────────────────────

docker-up: ## Start PostgreSQL and Redis
	docker compose up -d postgres redis

docker-up-reranker: ## Start PostgreSQL, Redis, and the Nemotron reranker sidecar (opt-in)
	docker compose --profile reranker up -d postgres redis reranker

docker-down: ## Stop all containers
	docker compose --profile reranker down

docker-logs: ## Follow logs from all containers
	docker compose logs -f

docker-reset: docker-down docker-up ## Stop and restart infrastructure containers

# ── Docker — application ──────────────────────────────────────────────────────

docker-build: ## Build the application Docker image
	docker compose build api worker

docker-api: ## Run the full stack including API service in Docker
	docker compose up -d

docker-worker: ## Start only the BullMQ worker service in Docker
	docker compose up -d worker

docker-stack: ## Start the full stack (all 5 services) in Docker
	docker compose up -d

docker-stack-logs: ## Follow logs from all application services
	docker compose logs -f api worker

# ── Clean ─────────────────────────────────────────────────────────────────────

clean: ## Remove build artifacts (dist/, .next/)
	rm -rf dist .next
