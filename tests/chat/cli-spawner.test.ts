import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  buildScriptCommand,
  detectPlatform,
  shouldWrapTty,
  spawnCli,
} from '../../src/chat/cli-spawner.js';

// Mock child_process.spawn
vi.mock('node:child_process', () => {
  const EventEmitter = require('node:events');

  function createMockProcess() {
    const proc = new EventEmitter();
    proc.stdin = { write: vi.fn(), end: vi.fn() };
    proc.stdout = new EventEmitter();
    proc.stderr = new EventEmitter();
    proc.kill = vi.fn();
    proc.pid = 12345;
    return proc;
  }

  return {
    spawn: vi.fn(() => createMockProcess()),
  };
});

import { spawn } from 'node:child_process';
const mockSpawn = vi.mocked(spawn);

describe('cli-spawner', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('detectPlatform', () => {
    it('returns "darwin" or "linux"', () => {
      const platform = detectPlatform();
      expect(['darwin', 'linux']).toContain(platform);
    });
  });

  describe('shouldWrapTty', () => {
    it('returns false for mode="never" regardless of TTY state', () => {
      expect(shouldWrapTty('never', true)).toBe(false);
      expect(shouldWrapTty('never', false)).toBe(false);
    });

    it('returns true for mode="always" regardless of TTY state', () => {
      expect(shouldWrapTty('always', true)).toBe(true);
      expect(shouldWrapTty('always', false)).toBe(true);
    });

    it('follows process TTY state for mode="auto"', () => {
      expect(shouldWrapTty('auto', true)).toBe(true);
      expect(shouldWrapTty('auto', false)).toBe(false);
    });

    it('falls back to env var when mode is omitted', () => {
      const prev = process.env.CHAT_CLI_TTY_WRAP;
      try {
        process.env.CHAT_CLI_TTY_WRAP = 'never';
        expect(shouldWrapTty(undefined, true)).toBe(false);
        process.env.CHAT_CLI_TTY_WRAP = 'always';
        expect(shouldWrapTty(undefined, false)).toBe(true);
      } finally {
        if (prev === undefined) delete process.env.CHAT_CLI_TTY_WRAP;
        else process.env.CHAT_CLI_TTY_WRAP = prev;
      }
    });
  });

  describe('buildScriptCommand', () => {
    it('wraps command with script for macOS', () => {
      const result = buildScriptCommand(
        'claude',
        ['-p', 'hello'],
        'darwin',
      );
      expect(result.command).toBe('script');
      expect(result.args).toEqual(['-q', '/dev/null', 'claude', '-p', 'hello']);
    });

    it('wraps command with script for Linux', () => {
      const result = buildScriptCommand(
        'claude',
        ['-p', 'hello'],
        'linux',
      );
      expect(result.command).toBe('script');
      expect(result.args).toEqual(['-qc', "'claude' '-p' 'hello'", '/dev/null']);
    });
  });

  describe('spawnCli', () => {
    it('spawns a process with filtered env', async () => {
      const proc = mockSpawn.mock.results[0]?.value;

      const promise = spawnCli({
        command: 'claude',
        args: ['-p', 'test'],
        env: { HOME: '/home/user', PATH: '/usr/bin' },
      });

      // Simulate process completing
      const spawnedProc = mockSpawn.mock.results[0]?.value;
      if (spawnedProc) {
        spawnedProc.stdout.emit('data', Buffer.from('hello world\n'));
        spawnedProc.emit('close', 0);
      }

      const result = await promise;
      expect(mockSpawn).toHaveBeenCalled();
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain('hello world');
    });

    it('pipes stdin when provided', async () => {
      const promise = spawnCli({
        command: 'claude',
        args: [],
        env: { HOME: '/home/user' },
        stdin: 'large prompt content',
      });

      const spawnedProc = mockSpawn.mock.results[0]?.value;
      if (spawnedProc) {
        spawnedProc.emit('close', 0);
      }

      await promise;

      expect(spawnedProc.stdin.write).toHaveBeenCalledWith('large prompt content');
      expect(spawnedProc.stdin.end).toHaveBeenCalled();
    });

    it('calls onStdoutLine for each line', async () => {
      const lines: string[] = [];

      const promise = spawnCli({
        command: 'ollama',
        args: ['run', 'phi4-mini:3.8b'],
        env: {},
        onStdoutLine: (line) => lines.push(line),
      });

      const spawnedProc = mockSpawn.mock.results[0]?.value;
      if (spawnedProc) {
        spawnedProc.stdout.emit('data', Buffer.from('line 1\nline 2\n'));
        spawnedProc.emit('close', 0);
      }

      await promise;
      expect(lines).toContain('line 1');
      expect(lines).toContain('line 2');
    });

    it('kills process on abort signal', async () => {
      const controller = new AbortController();

      const promise = spawnCli({
        command: 'claude',
        args: [],
        env: {},
        signal: controller.signal,
      });

      const spawnedProc = mockSpawn.mock.results[0]?.value;

      // Abort the signal
      controller.abort();

      // Simulate process exit after kill
      if (spawnedProc) {
        spawnedProc.emit('close', 137);
      }

      const result = await promise;
      expect(spawnedProc.kill).toHaveBeenCalled();
      expect(result.exitCode).toBe(137);
    });

    it('returns stderr on non-zero exit', async () => {
      const promise = spawnCli({
        command: 'claude',
        args: [],
        env: {},
      });

      const spawnedProc = mockSpawn.mock.results[0]?.value;
      if (spawnedProc) {
        spawnedProc.stderr.emit('data', Buffer.from('error: auth failed\n'));
        spawnedProc.emit('close', 1);
      }

      const result = await promise;
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain('error: auth failed');
    });
  });
});
