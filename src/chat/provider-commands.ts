import type { ProviderId } from './types.js';

/** Threshold for switching from -p flag to stdin piping. */
const STDIN_THRESHOLD = 100_000;

/** Default Ollama model when none specified. */
const DEFAULT_OLLAMA_MODEL = 'phi4-mini:3.8b';

/**
 * Claude Code built-in tool names we explicitly deny when running in the
 * MCP-only sandbox. Belt-and-suspenders over `--allowed-tools` in case a
 * future CLI version loosens allowlist semantics. Keep in sync with
 * Claude Code's published tool list; if new built-ins appear, add them
 * here rather than relying on the allowlist alone.
 */
export const CLAUDE_BUILTIN_TOOLS = [
  'Bash',
  'Read',
  'Write',
  'Edit',
  'Glob',
  'Grep',
  'WebFetch',
  'WebSearch',
  'NotebookRead',
  'NotebookEdit',
  'TodoWrite',
  'Task',
  'Agent',
] as const;

/** Pattern for the only tools Claude is allowed to call. Keep the server
 *  name `context-brain` in sync with MCP_SERVER_NAME in claude-mcp-config.ts
 *  and ALLOWED_TOOL_PREFIX in stream-json-parser.ts. */
export const CLAUDE_ALLOWED_TOOL_PATTERN = 'mcp__context-brain__*';

/**
 * Sandbox directive injected as Claude's system prompt when MCP mode is on.
 * Reinforces the allow/deny CLI flags in natural language — the model is
 * far less likely to try to reach for Read/Bash when told explicitly that
 * its toolset is restricted and why.
 *
 * The "do not attempt" framing matters: without it, Claude sometimes emits
 * a tool_use for a denied tool anyway, sees the denial, and wastes a turn
 * apologizing. Making the restriction explicit up front prevents the
 * wasted turn and cleans up the transcript.
 */
export const CLAUDE_MCP_SYSTEM_PROMPT =
  "You answer questions about a codebase using only the MCP tools provided under the `context-brain` server (tool names prefixed with `mcp__context-brain__`). You must not attempt to read files, run shell commands, search the web, or use any tool outside that namespace — those tools are not available. If the MCP tools do not provide sufficient information to answer the question, say so and suggest which MCP call would help. The context blocks below are pre-retrieved from the indexed graph and are authoritative; use the MCP tools to expand on them when the user needs more detail.";

/** Output format declared on the Claude / Gemini CLI invocation. Ollama is
 *  always plain text. */
export type ProviderOutputFormat = 'json' | 'stream-json' | 'text';

export interface ProviderCommandInput {
  provider: ProviderId;
  binaryPath: string;
  prompt: string;
  systemPrompt?: string;
  model?: string;
  /**
   * When set, Claude runs in the MCP-only sandbox:
   *   --mcp-config <path> + allow/deny lists + system prompt + stream-json.
   * Ignored for Ollama and Gemini.
   */
  mcpConfigPath?: string;
}

export interface ProviderCommandResult {
  command: string;
  args: string[];
  useStdin: boolean;
  stdinContent?: string;
  /**
   * Output format the CLI will produce. Consumers parse based on this:
   *   - `json`       — accumulate all stdout, parse via parseJsonProviderOutput
   *   - `stream-json`— NDJSON, parse each line via parseStreamJsonLine
   *   - `text`       — plain text, emit as-is
   */
  outputFormat: ProviderOutputFormat;
  /**
   * DEPRECATED alias for back-compat with callers checking `outputIsJson`.
   * True when `outputFormat === 'json'`. Remove once conversation-messages.ts
   * is updated to switch on outputFormat instead.
   */
  outputIsJson: boolean;
}

/**
 * Build the command and arguments for a specific LLM provider CLI.
 *
 * Provider formats per design doc SS5.1:
 *
 * Claude:  claude -p <prompt> --output-format json --dangerously-skip-permissions
 *          [--system-prompt <sys>] [--model <model>]
 *          For prompts > 100K chars: stdin piping, no -p flag.
 *
 * Ollama:  ollama run <model> (prompt piped via stdin)
 *
 * Gemini:  gemini -p <prompt> --output-format json [-m <model>]
 *          No --system-prompt flag; system prompt concatenated into user prompt.
 */
export function buildProviderCommand(input: ProviderCommandInput): ProviderCommandResult {
  switch (input.provider) {
    case 'claude':
      return buildClaudeCommand(input);
    case 'ollama':
      return buildOllamaCommand(input);
    case 'gemini':
      return buildGeminiCommand(input);
  }
}

function buildClaudeCommand(input: ProviderCommandInput): ProviderCommandResult {
  const args: string[] = [];
  const useLargePrompt = input.prompt.length > STDIN_THRESHOLD;
  const mcpMode = Boolean(input.mcpConfigPath);

  if (!useLargePrompt) {
    args.push('-p', input.prompt);
  }

  if (mcpMode) {
    // MCP-only sandbox. Stream-json is required to surface tool_use /
    // tool_result events as they happen; --verbose is what Claude Code needs
    // alongside stream-json when running in `-p` mode.
    args.push('--output-format', 'stream-json');
    args.push('--verbose');
    args.push('--mcp-config', input.mcpConfigPath as string);
    args.push('--allowed-tools', CLAUDE_ALLOWED_TOOL_PATTERN);
    args.push('--disallowed-tools', CLAUDE_BUILTIN_TOOLS.join(','));
    // System prompt — combine the sandbox directive with any caller-supplied
    // extension so we don't silently drop caller intent.
    const systemPrompt = input.systemPrompt
      ? `${CLAUDE_MCP_SYSTEM_PROMPT}\n\n${input.systemPrompt}`
      : CLAUDE_MCP_SYSTEM_PROMPT;
    args.push('--system-prompt', systemPrompt);
  } else {
    args.push('--output-format', 'json');
    if (input.systemPrompt) {
      args.push('--system-prompt', input.systemPrompt);
    }
  }

  // `--dangerously-skip-permissions` skips interactive permission prompts.
  // In `-p` non-interactive mode there are no prompts to skip, so this is
  // effectively a no-op; allow/deny lists still govern available tools.
  // Kept for consistency with the non-MCP path and to preserve existing
  // behavior on hosts where Claude's permission UI might otherwise appear.
  args.push('--dangerously-skip-permissions');

  if (input.model) {
    args.push('--model', input.model);
  }

  return {
    command: input.binaryPath,
    args,
    useStdin: useLargePrompt,
    stdinContent: useLargePrompt ? input.prompt : undefined,
    outputFormat: mcpMode ? 'stream-json' : 'json',
    outputIsJson: !mcpMode,
  };
}

function buildOllamaCommand(input: ProviderCommandInput): ProviderCommandResult {
  const model = input.model ?? DEFAULT_OLLAMA_MODEL;

  // Ollama: prompt is always piped via stdin for reliability
  // System prompt is concatenated into the prompt (Ollama CLI has no --system-prompt flag)
  let prompt = input.prompt;
  if (input.systemPrompt) {
    prompt = `${input.systemPrompt}\n\n${prompt}`;
  }

  return {
    command: input.binaryPath,
    args: ['run', model],
    useStdin: true,
    stdinContent: prompt,
    outputFormat: 'text',
    outputIsJson: false,
  };
}

function buildGeminiCommand(input: ProviderCommandInput): ProviderCommandResult {
  const args: string[] = [];

  // Gemini has no --system-prompt flag; concatenate into prompt
  let prompt = input.prompt;
  if (input.systemPrompt) {
    prompt = `${input.systemPrompt}\n\n${prompt}`;
  }

  const useLargePrompt = prompt.length > STDIN_THRESHOLD;

  if (!useLargePrompt) {
    args.push('-p', prompt);
  }

  args.push('--output-format', 'json');

  if (input.model) {
    args.push('-m', input.model);
  }

  return {
    command: input.binaryPath,
    args,
    useStdin: useLargePrompt,
    stdinContent: useLargePrompt ? prompt : undefined,
    outputFormat: 'json',
    outputIsJson: true,
  };
}
