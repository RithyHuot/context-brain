/**
 * Parse Claude CLI `--output-format stream-json` NDJSON events.
 *
 * Each stdout line is a standalone JSON envelope. The interesting shapes for
 * our chat/Ask AI integration are:
 *
 *   - `{"type":"assistant","message":{"content":[{"type":"text",...}]}}`        → emit `text`
 *   - `{"type":"assistant","message":{"content":[{"type":"tool_use",...}]}}`    → emit `tool_call`
 *   - `{"type":"user","message":{"content":[{"type":"tool_result",...}]}}`      → emit `tool_result`
 *   - `{"type":"result","subtype":"success","result":"...","usage":{...}}`      → emit `final`
 *   - `{"type":"result","subtype":"error_*","result":"..."}`                    → emit `error`
 *
 * A single line may carry multiple content blocks (e.g. Claude emits text +
 * tool_use together when announcing a tool call) — we emit one event per
 * block in the order they appear.
 *
 * **MCP-only sandbox safety net:** any `tool_use` whose `name` does not match
 * the `mcp__context-brain__*` prefix produces an `error` event instead of a
 * `tool_call`. Even if the CLI's `--allowed-tools` allowlist somehow fails
 * open, the server refuses to surface a Claude built-in (`Read`, `Bash`, etc.) to callers.
 *
 * Unknown `type` values return no events (forward compatibility with newer
 * Claude CLI versions — we ignore what we don't understand rather than
 * crashing the chat stream).
 */

export type StreamJsonEvent =
  | { kind: 'text'; text: string }
  | { kind: 'tool_call'; id: string; name: string; input: unknown }
  | { kind: 'tool_result'; id: string; content: string; isError: boolean }
  | {
      kind: 'final';
      text: string;
      usage?: { inputTokens: number; outputTokens: number };
    }
  | { kind: 'error'; message: string };

/** Allowed tool name prefix — MCP server name is `context-brain`. */
const ALLOWED_TOOL_PREFIX = 'mcp__context-brain__';

/** Top-level discriminated shapes we care about. Untyped fields are `unknown`
 *  because the CLI adds fields over time and we must tolerate extras. */
interface AssistantEnvelope {
  type: 'assistant';
  message?: { content?: ContentBlock[] };
}

interface UserEnvelope {
  type: 'user';
  message?: { content?: ContentBlock[] };
}

interface ResultEnvelope {
  type: 'result';
  subtype?: string;
  is_error?: boolean;
  result?: string;
  usage?: { input_tokens?: number; output_tokens?: number };
}

type ContentBlock =
  | { type: 'text'; text?: string }
  | { type: 'tool_use'; id?: string; name?: string; input?: unknown }
  | {
      type: 'tool_result';
      tool_use_id?: string;
      content?: string | Array<{ type?: string; text?: string }>;
      is_error?: boolean;
    };

export function parseStreamJsonLine(line: string): StreamJsonEvent[] {
  const trimmed = line.trim();
  if (!trimmed) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== 'object') return [];

  const env = parsed as { type?: string } & Record<string, unknown>;

  switch (env.type) {
    case 'assistant':
      return parseContentBlocks((env as AssistantEnvelope).message?.content);
    case 'user':
      return parseContentBlocks((env as UserEnvelope).message?.content);
    case 'result':
      return parseResult(env as ResultEnvelope);
    default:
      // system init, notifications, unknown future types — ignore.
      return [];
  }
}

function parseContentBlocks(blocks: ContentBlock[] | undefined): StreamJsonEvent[] {
  if (!blocks || !Array.isArray(blocks)) return [];
  const out: StreamJsonEvent[] = [];
  for (const block of blocks) {
    const event = blockToEvent(block);
    if (event) out.push(event);
  }
  return out;
}

function blockToEvent(block: ContentBlock): StreamJsonEvent | null {
  switch (block.type) {
    case 'text': {
      const text = typeof block.text === 'string' ? block.text : '';
      if (!text) return null;
      return { kind: 'text', text };
    }
    case 'tool_use': {
      const id = typeof block.id === 'string' ? block.id : '';
      const name = typeof block.name === 'string' ? block.name : '';
      const input = 'input' in block ? block.input : {};
      if (!name) {
        return { kind: 'error', message: 'tool_use block missing name' };
      }
      if (!name.startsWith(ALLOWED_TOOL_PREFIX)) {
        return {
          kind: 'error',
          message: `Claude attempted non-sandboxed tool: ${name}. Only ${ALLOWED_TOOL_PREFIX}* is allowed.`,
        };
      }
      return { kind: 'tool_call', id, name, input };
    }
    case 'tool_result': {
      const id = typeof block.tool_use_id === 'string' ? block.tool_use_id : '';
      const isError = block.is_error === true;
      const raw = block.content;
      const content = flattenToolResultContent(raw);
      return { kind: 'tool_result', id, content, isError };
    }
    default:
      return null;
  }
}

function flattenToolResultContent(
  content: string | Array<{ type?: string; text?: string }> | undefined,
): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((b) => (b && typeof b.text === 'string' ? b.text : ''))
    .filter((s) => s.length > 0)
    .join('\n');
}

function parseResult(env: ResultEnvelope): StreamJsonEvent[] {
  const isError = env.is_error === true || (env.subtype && env.subtype !== 'success');
  if (isError) {
    const message = env.result || env.subtype || 'unknown error from Claude CLI';
    return [{ kind: 'error', message }];
  }

  const usage =
    env.usage && typeof env.usage.input_tokens === 'number' && typeof env.usage.output_tokens === 'number'
      ? { inputTokens: env.usage.input_tokens, outputTokens: env.usage.output_tokens }
      : undefined;

  return [{ kind: 'final', text: env.result ?? '', usage }];
}
