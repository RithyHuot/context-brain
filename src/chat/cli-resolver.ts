import { spawnSync } from 'node:child_process';
import { logger } from '../lib/logger.js';
import type { ProviderId } from './types.js';

/** Map of provider ID to its env var override for binary path. */
export const PROVIDER_ENV_VARS: Record<ProviderId, string> = {
  claude: 'CLAUDE_CLI_PATH',
  ollama: 'OLLAMA_CLI_PATH',
  gemini: 'GEMINI_CLI_PATH',
};

/** Install hint per provider — surfaced in the NO_LLM_PROVIDER error message. */
export const INSTALL_HINTS: Record<ProviderId, string> = {
  claude: 'npm install -g @anthropic-ai/claude-code',
  ollama: 'https://ollama.com/download',
  gemini: 'npm install -g @google/gemini-cli',
};

/**
 * Resolve the path to a CLI binary for a given provider.
 *
 * Resolution order:
 * 1. Check provider-specific env var (e.g., CLAUDE_CLI_PATH)
 * 2. Fall back to `which <binary>` lookup
 * 3. Return null if not found (provider marked permanently unavailable)
 *
 * @param provider - The provider to resolve
 * @returns Absolute path to the binary, or null if not found
 */
export function resolveBinary(provider: ProviderId): string | null {
  // 1. Check provider-specific env var
  const envVar = PROVIDER_ENV_VARS[provider];
  const envPath = process.env[envVar];
  if (envPath) {
    return envPath;
  }

  // 2. Fall back to `which` lookup.
  // Uses spawnSync (not execSync with a template literal) to avoid shell
  // interpretation — `provider` is typed as ProviderId so injection is
  // impossible today, but defense-in-depth removes any shell entirely.
  const result = spawnSync('which', [provider], { encoding: 'utf-8' });
  if (result.status === 0) {
    const trimmed = result.stdout.trim();
    if (trimmed) return trimmed;
  }

  return null;
}

/** Result of resolving all providers. */
export interface ResolvedProviders {
  claude: string | null;
  ollama: string | null;
  gemini: string | null;
}

/** Coarse resolution status per provider, safe to expose over the health endpoint. */
export type ProviderResolutionStatus = 'resolved' | 'missing';

export interface ProviderStatusMap {
  claude: ProviderResolutionStatus;
  ollama: ProviderResolutionStatus;
  gemini: ProviderResolutionStatus;
}

/**
 * Return provider resolution status without logging.
 *
 * Suitable for the readiness endpoint which polls every 30 s; using
 * `resolveAllProviders()` there would spam a warning per missing provider
 * per poll per client.
 */
export function getProviderStatus(): ProviderStatusMap {
  const providers: ProviderId[] = ['claude', 'ollama', 'gemini'];
  const result = {} as ProviderStatusMap;
  for (const provider of providers) {
    result[provider] = resolveBinary(provider) ? 'resolved' : 'missing';
  }
  return result;
}

/**
 * Resolve binary paths for all providers at startup.
 *
 * Logs a warning for each provider whose binary cannot be found:
 * "CLI binary not found for provider '<name>'. Install the CLI or set <ENV_VAR>_CLI_PATH."
 */
export function resolveAllProviders(): ResolvedProviders {
  const providers: ProviderId[] = ['claude', 'ollama', 'gemini'];
  const result: ResolvedProviders = { claude: null, ollama: null, gemini: null };

  for (const provider of providers) {
    const path = resolveBinary(provider);
    result[provider] = path;

    if (!path) {
      const envVar = PROVIDER_ENV_VARS[provider];
      logger.warn(
        { provider, envVar },
        `CLI binary not found for provider '${provider}'. Install the CLI or set ${envVar}.`,
      );
    }
  }

  return result;
}
