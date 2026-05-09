import { describe, it, expect } from 'vitest';
import { buildProviderCommand } from '../../src/chat/provider-commands.js';

describe('provider-commands', () => {
  describe('buildProviderCommand - claude', () => {
    it('builds basic claude command with -p flag', () => {
      const cmd = buildProviderCommand({
        provider: 'claude',
        binaryPath: '/usr/local/bin/claude',
        prompt: 'What is auth?',
      });

      expect(cmd.command).toBe('/usr/local/bin/claude');
      expect(cmd.args).toContain('-p');
      expect(cmd.args).toContain('What is auth?');
      expect(cmd.args).toContain('--output-format');
      expect(cmd.args).toContain('json');
      expect(cmd.args).toContain('--dangerously-skip-permissions');
      expect(cmd.useStdin).toBe(false);
    });

    it('includes --system-prompt when provided', () => {
      const cmd = buildProviderCommand({
        provider: 'claude',
        binaryPath: '/bin/claude',
        prompt: 'hello',
        systemPrompt: 'You are a helpful assistant.',
      });

      expect(cmd.args).toContain('--system-prompt');
      expect(cmd.args).toContain('You are a helpful assistant.');
    });

    it('includes --model when provided', () => {
      const cmd = buildProviderCommand({
        provider: 'claude',
        binaryPath: '/bin/claude',
        prompt: 'hello',
        model: 'claude-opus-4-0-20250514',
      });

      expect(cmd.args).toContain('--model');
      expect(cmd.args).toContain('claude-opus-4-0-20250514');
    });

    it('uses stdin for prompts > 100K chars', () => {
      const longPrompt = 'x'.repeat(100_001);
      const cmd = buildProviderCommand({
        provider: 'claude',
        binaryPath: '/bin/claude',
        prompt: longPrompt,
      });

      expect(cmd.useStdin).toBe(true);
      expect(cmd.stdinContent).toBe(longPrompt);
      // -p flag should NOT be present when using stdin
      expect(cmd.args).not.toContain('-p');
      expect(cmd.args).not.toContain(longPrompt);
    });
  });

  describe('buildProviderCommand - ollama', () => {
    it('builds ollama run command with model', () => {
      const cmd = buildProviderCommand({
        provider: 'ollama',
        binaryPath: '/usr/local/bin/ollama',
        prompt: 'Explain the code',
        model: 'phi4-mini:3.8b',
      });

      expect(cmd.command).toBe('/usr/local/bin/ollama');
      expect(cmd.args[0]).toBe('run');
      expect(cmd.args[1]).toBe('phi4-mini:3.8b');
      // Ollama always uses stdin for prompt
      expect(cmd.useStdin).toBe(true);
      expect(cmd.stdinContent).toBe('Explain the code');
    });

    it('uses default ollama model when none specified', () => {
      const cmd = buildProviderCommand({
        provider: 'ollama',
        binaryPath: '/bin/ollama',
        prompt: 'hello',
      });

      expect(cmd.args[0]).toBe('run');
      expect(cmd.args[1]).toBe('phi4-mini:3.8b');
    });
  });

  describe('buildProviderCommand - gemini', () => {
    it('builds gemini command with -p flag', () => {
      const cmd = buildProviderCommand({
        provider: 'gemini',
        binaryPath: '/bin/gemini',
        prompt: 'hello',
      });

      expect(cmd.command).toBe('/bin/gemini');
      expect(cmd.args).toContain('-p');
      expect(cmd.args).toContain('--output-format');
      expect(cmd.args).toContain('json');
    });

    it('concatenates system prompt into user prompt (no --system-prompt flag)', () => {
      const cmd = buildProviderCommand({
        provider: 'gemini',
        binaryPath: '/bin/gemini',
        prompt: 'What is auth?',
        systemPrompt: 'You are an expert.',
      });

      // System prompt should be concatenated, not a separate flag
      expect(cmd.args).not.toContain('--system-prompt');
      const promptIdx = cmd.args.indexOf('-p');
      const promptValue = cmd.args[promptIdx + 1];
      expect(promptValue).toContain('You are an expert.');
      expect(promptValue).toContain('What is auth?');
    });

    it('includes -m when model provided', () => {
      const cmd = buildProviderCommand({
        provider: 'gemini',
        binaryPath: '/bin/gemini',
        prompt: 'hello',
        model: 'gemini-2.0-flash',
      });

      expect(cmd.args).toContain('-m');
      expect(cmd.args).toContain('gemini-2.0-flash');
    });
  });

  describe('buildProviderCommand - claude MCP-only sandbox', () => {
    it('switches to stream-json output and enforces the allow/deny lists when mcpConfigPath is set', () => {
      const cmd = buildProviderCommand({
        provider: 'claude',
        binaryPath: '/bin/claude',
        prompt: 'What does spawnCli do?',
        mcpConfigPath: '/tmp/context-brain-mcp-abc.json',
      });

      expect(cmd.args).toContain('--mcp-config');
      expect(cmd.args).toContain('/tmp/context-brain-mcp-abc.json');

      // Output format flips to stream-json so we can observe tool_use events.
      expect(cmd.args).toContain('--output-format');
      expect(cmd.args).toContain('stream-json');
      expect(cmd.args).toContain('--verbose');
      expect(cmd.outputFormat).toBe('stream-json');
      expect(cmd.outputIsJson).toBe(false);

      // Allowlist — only the context-brain MCP tools are permitted.
      expect(cmd.args).toContain('--allowed-tools');
      expect(cmd.args).toContain('mcp__context-brain__*');

      // Denylist — Claude built-ins are explicitly refused.
      expect(cmd.args).toContain('--disallowed-tools');
      const denyIdx = cmd.args.indexOf('--disallowed-tools');
      const denyList = cmd.args[denyIdx + 1];
      expect(denyList).toMatch(/\bRead\b/);
      expect(denyList).toMatch(/\bBash\b/);
      expect(denyList).toMatch(/\bGrep\b/);
      expect(denyList).toMatch(/\bWebFetch\b/);
      expect(denyList).toMatch(/\bGlob\b/);

      // Sandbox system prompt is always present in MCP mode.
      expect(cmd.args).toContain('--system-prompt');
      const sysIdx = cmd.args.indexOf('--system-prompt');
      expect(cmd.args[sysIdx + 1]).toMatch(/only the MCP tools/i);
      expect(cmd.args[sysIdx + 1]).toMatch(/mcp__context-brain__/);
    });

    it('combines a caller systemPrompt with the sandbox directive (does not drop caller intent)', () => {
      const cmd = buildProviderCommand({
        provider: 'claude',
        binaryPath: '/bin/claude',
        prompt: 'hello',
        mcpConfigPath: '/tmp/x.json',
        systemPrompt: 'Also: focus on auth-related files.',
      });
      const sysIdx = cmd.args.indexOf('--system-prompt');
      const value = cmd.args[sysIdx + 1];
      expect(value).toMatch(/only the MCP tools/i);
      expect(value).toMatch(/focus on auth-related files/);
    });

    it('non-MCP claude path is unchanged — json output, no allow/deny flags', () => {
      const cmd = buildProviderCommand({
        provider: 'claude',
        binaryPath: '/bin/claude',
        prompt: 'hello',
      });
      expect(cmd.outputFormat).toBe('json');
      expect(cmd.outputIsJson).toBe(true);
      expect(cmd.args).toContain('--output-format');
      expect(cmd.args).toContain('json');
      expect(cmd.args).not.toContain('--allowed-tools');
      expect(cmd.args).not.toContain('--disallowed-tools');
      expect(cmd.args).not.toContain('--mcp-config');
      expect(cmd.args).not.toContain('stream-json');
    });

    it('ollama outputFormat is always "text" regardless of MCP mode', () => {
      const cmd = buildProviderCommand({
        provider: 'ollama',
        binaryPath: '/bin/ollama',
        prompt: 'hello',
        // MCP config is ignored for non-Claude providers — neither Ollama nor
        // Gemini support our MCP sandbox today, so they stay on plain text / JSON.
        mcpConfigPath: '/tmp/x.json',
      });
      expect(cmd.outputFormat).toBe('text');
      expect(cmd.args).not.toContain('--mcp-config');
      expect(cmd.args).not.toContain('--allowed-tools');
    });

    it('gemini outputFormat is "json" regardless of MCP mode', () => {
      const cmd = buildProviderCommand({
        provider: 'gemini',
        binaryPath: '/bin/gemini',
        prompt: 'hello',
        mcpConfigPath: '/tmp/x.json',
      });
      expect(cmd.outputFormat).toBe('json');
      expect(cmd.args).not.toContain('--mcp-config');
      expect(cmd.args).not.toContain('--allowed-tools');
      expect(cmd.args).not.toContain('stream-json');
    });
  });
});
