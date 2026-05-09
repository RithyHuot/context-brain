import { AppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import {
  INSTALL_HINTS,
  PROVIDER_ENV_VARS,
  resolveBinary as defaultResolveBinary,
} from './cli-resolver.js';
import type { ProviderId, SpawnResult } from './types.js';

/** Max characters of provider stderr to include in the aggregated NO_LLM_PROVIDER error. */
const ERROR_SNIPPET_LIMIT = 500;

/** Check if an error message indicates a transient (retryable) error. */
export function isTransientError(errorMessage: string): boolean {
  const lower = errorMessage.toLowerCase();
  return (
    lower.includes('429') ||
    /\b5\d{2}\b/.test(errorMessage) ||
    lower.includes('etimedout') ||
    lower.includes('timed out') ||
    lower.includes('econnreset') ||
    lower.includes('econnrefused')
  );
}

/** Check if an error message indicates a permanent (non-retryable) error. */
export function isPermanentError(errorMessage: string): boolean {
  const lower = errorMessage.toLowerCase();
  return (
    lower.includes('401') ||
    lower.includes('403') ||
    lower.includes('enoent') ||
    lower.includes('quota')
  );
}

interface ProviderEntry {
  id: ProviderId;
}

interface CircuitState {
  failureCount: number;
  openedAt: number | null;
}

export type ResolveBinaryFn = (provider: ProviderId) => string | null;

export interface FallbackChainConfig {
  providers: ProviderEntry[];
  /**
   * Binary resolver called per-invocation for each provider in the chain.
   * Defaults to cli-resolver.resolveBinary. Resolving per call (not at
   * startup) means installing a CLI or setting *_CLI_PATH while the server
   * is running takes effect on the next chat request without a restart.
   */
  resolveBinary?: ResolveBinaryFn;
  /** Max retries for transient errors per provider (default 3). */
  maxRetries: number;
  /** Base delay in ms for exponential backoff (default 1000). */
  baseDelayMs: number;
  /** Consecutive failures to open circuit breaker (default 3). */
  circuitBreakerThreshold: number;
  /** Time in ms before circuit breaker resets (half-open) (default 60000). */
  circuitBreakerResetMs: number;
}

export type ExecuteFn = (
  providerId: ProviderId,
  binaryPath: string,
) => Promise<SpawnResult>;

/**
 * Provider fallback chain with retry and circuit breaker.
 *
 * Behavior:
 * - Resolves each provider's binary per-invocation (not cached at startup)
 * - Skips providers whose binary cannot be resolved
 * - Transient errors (429, 5xx, timeout) are retried up to maxRetries with exponential backoff
 * - Permanent errors (401, 403, ENOENT) fail fast and move to next provider
 * - Circuit breaker opens after circuitBreakerThreshold consecutive failures
 * - If ALL providers fail, throws with code NO_LLM_PROVIDER
 */
export class ProviderFallbackChain {
  private config: FallbackChainConfig;
  private resolveBinary: ResolveBinaryFn;
  private circuits: Map<ProviderId, CircuitState> = new Map();

  constructor(config: FallbackChainConfig) {
    this.config = config;
    this.resolveBinary = config.resolveBinary ?? defaultResolveBinary;

    for (const provider of config.providers) {
      this.circuits.set(provider.id, { failureCount: 0, openedAt: null });
    }
  }

  /**
   * Execute an LLM call through the fallback chain.
   *
   * @param fn - Function that spawns the CLI for a given provider
   * @returns The SpawnResult from the first successful provider
   * @throws Error with code NO_LLM_PROVIDER if all providers fail
   */
  async execute(fn: ExecuteFn): Promise<SpawnResult> {
    const errors: string[] = [];
    const missing: ProviderId[] = [];

    for (const provider of this.config.providers) {
      const binaryPath = this.resolveBinary(provider.id);

      if (!binaryPath) {
        missing.push(provider.id);
        errors.push(`${provider.id}: binary not found`);
        continue;
      }

      // Skip providers with open circuit breaker
      if (this.isCircuitOpen(provider.id)) {
        errors.push(`${provider.id}: circuit breaker open`);
        continue;
      }

      // Try this provider with retries for transient errors
      const attempt = await this.tryProvider(provider, binaryPath, fn);

      if (attempt.ok) {
        this.recordSuccess(provider.id);
        return attempt.result;
      }

      errors.push(`${provider.id}: ${truncate(attempt.errorText)}`);
    }

    throw new AppError(
      503,
      'SERVICE_UNAVAILABLE',
      buildNoProviderMessage(errors, missing),
    );
  }

  private async tryProvider(
    provider: ProviderEntry,
    binaryPath: string,
    fn: ExecuteFn,
  ): Promise<
    | { ok: true; result: SpawnResult }
    | { ok: false; errorText: string }
  > {
    let lastErrorText = 'unknown error';

    for (let attempt = 0; attempt <= this.config.maxRetries; attempt++) {
      const result = await fn(provider.id, binaryPath);

      // Success
      if (result.exitCode === 0) {
        return { ok: true, result };
      }

      const errorText = (result.stderr || result.stdout || '').trim() || 'empty output';
      lastErrorText = errorText;

      logger.warn(
        {
          provider: provider.id,
          exitCode: result.exitCode,
          attempt,
          stderr: truncate(errorText),
        },
        `LLM CLI ${provider.id} exited non-zero`,
      );

      // Permanent error: fail fast, move to next provider
      if (isPermanentError(errorText)) {
        this.recordFailure(provider.id);
        return { ok: false, errorText };
      }

      // Transient error: retry with backoff (unless this was the last attempt)
      if (isTransientError(errorText) && attempt < this.config.maxRetries) {
        const delay = this.config.baseDelayMs * Math.pow(2, attempt);
        await sleep(delay);
        continue;
      }

      // Unknown error or retries exhausted
      this.recordFailure(provider.id);
      return { ok: false, errorText };
    }

    return { ok: false, errorText: lastErrorText };
  }

  private isCircuitOpen(providerId: ProviderId): boolean {
    const state = this.circuits.get(providerId);
    if (!state || !state.openedAt) return false;

    // Check if enough time has passed to try again (half-open)
    const elapsed = Date.now() - state.openedAt;
    if (elapsed >= this.config.circuitBreakerResetMs) {
      // Reset to half-open: allow one attempt
      state.openedAt = null;
      state.failureCount = 0;
      return false;
    }

    return true;
  }

  private recordSuccess(providerId: ProviderId): void {
    const state = this.circuits.get(providerId);
    if (state) {
      state.failureCount = 0;
      state.openedAt = null;
    }
  }

  private recordFailure(providerId: ProviderId): void {
    const state = this.circuits.get(providerId);
    if (!state) return;

    state.failureCount++;
    if (state.failureCount >= this.config.circuitBreakerThreshold) {
      state.openedAt = Date.now();
    }
  }
}

function buildNoProviderMessage(errors: string[], missing: ProviderId[]): string {
  const header = `NO_LLM_PROVIDER: No LLM CLI available. Errors: ${errors.join(' | ')}.`;
  if (missing.length === 0) return header;

  const hints = missing
    .map(
      (id) =>
        `  - ${id}: install with \`${INSTALL_HINTS[id]}\` or set ${PROVIDER_ENV_VARS[id]} to an absolute binary path`,
    )
    .join('\n');
  return `${header}\nTo install a missing CLI:\n${hints}`;
}

function truncate(text: string): string {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= ERROR_SNIPPET_LIMIT) return collapsed;
  return collapsed.slice(0, ERROR_SNIPPET_LIMIT) + '…';
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
