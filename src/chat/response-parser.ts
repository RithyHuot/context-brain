import { repairJson } from './json-repair.js';

/**
 * Maximum bytes to accumulate from a provider CLI before treating the
 * response as oversized. Import this in routes to cap buffer growth.
 */
export const MAX_JSON_BUFFER_BYTES = 10 * 1024 * 1024; // 10 MB

/**
 * Strip ANSI escape sequences and carriage returns emitted by the `script`
 * TTY wrapper before attempting JSON.parse.
 *
 * The `script` utility can embed CSI sequences (colours, cursor movement)
 * and `\r` in its output even when the child process is non-interactive.
 */
function stripAnsi(s: string): string {
  return s
    .replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '') // CSI sequences: ESC [ ... <letter>
    .replace(/\x1b[()][A-Za-z0-9]/g, '')   // Character-set designators: ESC ( <x>
    .replace(/\r/g, '');                    // carriage returns from TTY line endings
}

/**
 * Claude CLI (--output-format json) final result shape.
 * The `result` field holds the full assistant response text.
 */
interface ClaudeJsonResult {
  type?: string;
  subtype?: string;
  is_error?: boolean;
  result?: string;
}

/**
 * Extract the user-visible response text from the accumulated JSON output
 * of a Claude or Gemini CLI process.
 *
 * Claude CLI (--output-format json) emits one JSON object at process exit:
 *   {"type":"result","subtype":"success","is_error":false,"result":"<text>",...}
 *
 * Gemini CLI uses a similar envelope; several candidate field names are tried
 * in priority order to stay robust across CLI versions.
 *
 * The buffer is ANSI-stripped before parsing because the `script` TTY wrapper
 * can embed escape sequences that break JSON.parse.
 *
 * Returns null when no text can be extracted — caller should log and handle
 * gracefully (do not fall back to raw buffer contents).
 */
export function parseJsonProviderOutput(raw: string): string | null {
  const trimmed = stripAnsi(raw).trim();
  if (!trimmed) return null;

  // Try the whole buffer first (compact single-line JSON is the common case),
  // then individual lines (in case there is preamble output before the JSON).
  // Deduplicate so a single-line buffer isn't parsed twice.
  const seen = new Set<string>();
  const candidates = [trimmed, ...trimmed.split('\n').map((l) => stripAnsi(l).trim()).filter(Boolean)];

  for (const candidate of candidates) {
    if (seen.has(candidate)) continue;
    seen.add(candidate);

    try {
      const parsed = JSON.parse(candidate) as ClaudeJsonResult & Record<string, unknown>;

      // Never surface error responses as successful content
      if (parsed.is_error === true) return null;

      // Claude CLI: {"type":"result","result":"<text>"}
      if (typeof parsed.result === 'string' && parsed.result.length > 0) {
        return parsed.result;
      }

      // Gemini CLI and other envelope shapes — ordered by specificity
      for (const field of ['text', 'content', 'response', 'output'] as const) {
        const val = parsed[field];
        if (typeof val === 'string' && val.length > 0) {
          return val;
        }
      }
    } catch {
      // Not valid JSON for this candidate — try the next
    }
  }

  // All direct parse attempts failed. Try a one-pass JSON repair before giving up.
  // This handles common LLM output issues: trailing commas, markdown code fences,
  // missing closing braces, single-quote delimiters.
  const repaired = repairJson(trimmed);
  if (repaired !== trimmed) {
    try {
      const parsed = JSON.parse(repaired) as ClaudeJsonResult & Record<string, unknown>;
      if (parsed.is_error !== true) {
        if (typeof parsed.result === 'string' && parsed.result.length > 0) return parsed.result;
        for (const field of ['text', 'content', 'response', 'output'] as const) {
          const val = parsed[field];
          if (typeof val === 'string' && val.length > 0) return val;
        }
      }
    } catch {
      // Repair didn't produce parseable JSON either
    }
  }

  // Could not extract any text. Return null so callers log a warning and
  // handle gracefully rather than exposing raw subprocess output (which can
  // contain stack traces, CLI error messages, or terminal control sequences).
  return null;
}
