
/**
 * Complete allowlist of environment variables safe to pass to CLI subprocesses.
 *
 * SECURITY: This is an explicit allowlist -- any variable not listed here is
 * stripped before child_process.spawn. New env vars must be opted in by adding
 * them to this list. Never use a denylist approach.
 *
 * Ref: Design doc SS5.1 -- env var allowlist table.
 *
 * Note: OLLAMA_BASE_URL is intentionally NOT in this list. It is set
 * programmatically from OLLAMA_URL (via the mapping in buildChildEnv) so that
 * the mapping always wins over any OLLAMA_BASE_URL that might exist in the host
 * environment. If OLLAMA_BASE_URL were in this list, the loop could silently
 * overwrite the intentional mapping.
 */
export const ENV_ALLOWLIST: ReadonlyArray<string> = [
  'HOME',             // Required by most CLIs for config file lookup
  'USER',             // macOS keychain ACL reads USER to authorize OAuth token access — without it, Claude CLI reports "Not logged in"
  'LOGNAME',          // POSIX equivalent of USER (Linux parity)
  'PATH',             // Binary resolution
  'NODE_ENV',         // Runtime environment hint
  'LANG',             // Locale / character encoding
  'LC_ALL',           // Locale override
  'TMPDIR',           // Temp file location (macOS/Linux)
  'TEMP',             // Temp file location (Windows compat)
  'TMP',              // Temp file location (Windows compat)
  'SHELL',            // Shell identity (some CLIs check this)
  'TERM',             // Terminal type (needed for TTY emulation via `script`)
  'CLAUDE_CLI_PATH',  // Override path to `claude` binary
  'OLLAMA_CLI_PATH',  // Override path to `ollama` binary
  'GEMINI_CLI_PATH',  // Override path to `gemini` binary
] as const;

/**
 * Build a filtered environment for CLI child processes.
 *
 * Only variables in ENV_ALLOWLIST are included. Special mapping:
 * - OLLAMA_URL (app config) -> OLLAMA_BASE_URL (what Ollama CLI reads)
 *
 * DATABASE_URL, REDIS_URL, and any other secrets are never passed through.
 * OLLAMA_BASE_URL is not read from process.env to prevent host-side overrides
 * of the intentional OLLAMA_URL mapping.
 */
export function buildChildEnv(): Record<string, string> {
  const env: Record<string, string> = {};

  for (const key of ENV_ALLOWLIST) {
    const value = process.env[key];
    if (value !== undefined) {
      env[key] = value;
    }
  }

  // Map OLLAMA_URL -> OLLAMA_BASE_URL without mutating process.env.
  // Applied after the loop and not in the allowlist so this always wins over
  // any OLLAMA_BASE_URL inherited from the host environment.
  // The app uses OLLAMA_URL internally; the Ollama CLI reads OLLAMA_BASE_URL.
  const ollamaUrl = process.env.OLLAMA_URL;
  if (ollamaUrl) {
    env.OLLAMA_BASE_URL = ollamaUrl;
  }

  return env;
}
