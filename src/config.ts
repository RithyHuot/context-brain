import { join } from 'node:path';
import { homedir } from 'node:os';
import { z } from 'zod';
import { AppError } from './lib/errors.js';

/**
 * Expand a leading `~` or `~/` to the current user's home directory.
 *
 * `.env` files store raw strings and don't shell-expand tildes, so
 * `GRAMMARS_DIR=~/.context-brain/grammars` gets through as the literal
 * string `~/.context-brain/grammars`. Node's `path.resolve` treats `~` as
 * a regular relative segment, so the path ends up rooted at cwd — and
 * every grammar load then fails silently, dropping us into line-based
 * fallback chunking. Expand it here so downstream code always sees an
 * absolute, tilde-free path.
 */
function expandTilde(p: string): string {
  if (p === '~') return homedir();
  if (p.startsWith('~/')) return join(homedir(), p.slice(2));
  return p;
}

const configSchema = z.object({
  DATABASE_URL: z.string().url().startsWith('postgres'),
  REDIS_URL: z.string().min(1),
  PORT: z.coerce.number().int().min(1).max(65535).default(41355),
  LOG_LEVEL: z
    .enum(['debug', 'info', 'warn', 'error', 'fatal'])
    .default('info'),
  EMBEDDING_MODEL: z.string().default('nomic-embed-text-v2-moe'),
  EMBEDDING_DIMENSIONS: z.coerce.number().int().min(1).default(768),
  OLLAMA_URL: z.string().default('http://host.docker.internal:11434'),
  QUERY_REWRITE_MODEL: z.string().default('phi4-mini'),
  QUERY_REWRITE_ENABLED: z.coerce.boolean().default(true),
  RERANKER_URL: z.string().url().startsWith('http').default('http://127.0.0.1:48080'),
  RERANKER_MAX_CHUNKS: z.coerce.number().int().min(1).default(200),
  RERANKER_TIER1_ENABLED: z.coerce.boolean().default(false),

  RAG_CACHE_TTL_MS: z.coerce.number().int().min(0).default(3_600_000),
  RAG_CACHE_MAX_QUERY_LENGTH: z.coerce.number().int().min(1).default(50_000),

  RAG_HYDE_ENABLED: z.coerce.boolean().default(false),
  HYDE_MODEL: z.string().default('phi4-mini'),
  HYDE_TIMEOUT_MS: z.coerce.number().int().min(100).default(3000),

  WORKSPACE_ROOT: z.string().default('/workspace').transform(expandTilde),
  INDEXES_DIR: z
    .string()
    .default(join(homedir(), '.context-brain', 'indexes'))
    .transform(expandTilde),
  GRAMMARS_DIR: z
    .string()
    .default(join(homedir(), '.context-brain', 'grammars'))
    .transform(expandTilde),

  MCP_POOL_SIZE: z.coerce.number().int().min(1).default(4),
  MCP_MAX_WAITERS: z.coerce.number().int().min(1).default(100),

  // Claude MCP gateway: lets Claude Code call our MCP tools over
  // HTTP during a chat/Ask AI turn, scoped to a specific collection).
  CLAUDE_MCP_ENABLED: z.coerce.boolean().default(false),
  // Shared secret used to HMAC-sign per-turn gateway tokens. Required when
  // CLAUDE_MCP_ENABLED=true — loadConfig() refuses to boot otherwise (see below).
  MCP_GATEWAY_TOKEN_SECRET: z.string().optional(),
  MCP_GATEWAY_TOKEN_TTL_MS: z.coerce.number().int().min(1_000).default(300_000),
  // Session idle timeout — gateway releases the pinned pool slot after this
  // much silence on a session. 5 min matches token TTL.
  MCP_GATEWAY_SESSION_IDLE_MS: z.coerce.number().int().min(1_000).default(300_000),

  // Whether to wrap provider CLIs (claude/ollama/gemini) with `script` for
  // TTY emulation. `auto` enables wrapping only when the server process has
  // a controlling TTY (interactive dev); `script` fails with
  // "tcgetattr/ioctl: Operation not supported on socket" in non-TTY contexts
  // like launchd, systemd, Docker, or IDE-launched servers.
  CHAT_CLI_TTY_WRAP: z.enum(['auto', 'always', 'never']).default('auto'),
});

export type Config = z.infer<typeof configSchema>;

/** Queue configuration (static, not env-driven). */
export const queueConfig = {
  indexing: {
    name: 'indexing' as const,
    concurrency: 2,
    retryAttempts: 3,
    retryDelay: 5_000,
  },
  documentEmbedding: {
    name: 'document-embedding' as const,
    concurrency: 4,
    retryAttempts: 3,
    retryDelay: 2_000,
  },
  maintenance: {
    name: 'maintenance' as const,
    concurrency: 1,
    retryAttempts: 1,
  },
} as const;

/** Worker defaults. */
export const workerConfig = {
  lockDuration: 600_000,       // 10 min
  maxStalledCount: 2,
  stalledInterval: 30_000,     // 30s
  lockRenewTime: 300_000,      // 5 min (lockDuration / 2)
} as const;

/** SSE defaults. */
export const sseConfig = {
  heartbeatIntervalMs: 15_000, // 15s
  replayBufferSize: 10,
} as const;

/** Chunking defaults. */
export const chunkingConfig = {
  maxChunkSize: 1500,
  overlap: 200,
  codeMaxChars: 1800,
} as const;

/** Maintenance defaults. */
export const maintenanceConfig = {
  orphanSweepIntervalMs: 60_000,       // 60s
  staleProcessingTimeoutMs: 600_000,   // 10 min — same as lockDuration
} as const;

/** MCP pool defaults. */
export const mcpPoolConfig = {
  acquireTimeoutMs: 30_000,
} as const;

/** HyDE query expansion defaults. */
export const hydeConfig = {
  maxGeneratedChars: 1000,
  maxQueryChars: 2000,
  promptTemplate: (query: string) =>
    `Generate a short, representative code snippet (≤20 lines) that directly answers this question. Output only code, no explanation.\n\nQuestion: ${query}`,
} as const;

/** Job retention defaults. */
export const jobRetentionConfig = {
  removeOnFailAge: 604_800,    // 7 days in seconds
  removeOnComplete: 1_000,     // keep last 1000 completed
} as const;

/** Query rewriting config defaults. */
export const queryRewriteConfig = {
  enabled: true,  // default; overridden by QUERY_REWRITE_ENABLED env var
} as const;

let _config: Config | null = null;

export function loadConfig(): Config {
  if (_config) return _config;

  const result = configSchema.safeParse(process.env);
  if (!result.success) {
    const formatted = result.error.issues
      .map((i) => `  ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new AppError(500, 'INTERNAL_ERROR', `Invalid configuration:\n${formatted}`);
  }

  // CLAUDE_MCP_ENABLED requires a token secret — refuse to boot otherwise so
  // the gateway never runs unauthenticated, even accidentally.
  if (result.data.CLAUDE_MCP_ENABLED && !result.data.MCP_GATEWAY_TOKEN_SECRET) {
    throw new AppError(
      500,
      'INTERNAL_ERROR',
      'CLAUDE_MCP_ENABLED=true requires MCP_GATEWAY_TOKEN_SECRET to be set.',
    );
  }

  _config = result.data;
  return _config;
}

/** Reset config singleton (for tests). */
export function resetConfig(): void {
  _config = null;
}