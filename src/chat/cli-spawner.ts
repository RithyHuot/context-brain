import { spawn as nodeSpawn } from 'node:child_process';
import { platform as osPlatform } from 'node:os';
import type { SpawnOptions, SpawnResult } from './types.js';

type Platform = 'darwin' | 'linux';
type TtyWrapMode = 'auto' | 'always' | 'never';

const DEFAULT_ACTIVITY_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes
const DEFAULT_HARD_CAP_TIMEOUT_MS = 60 * 60 * 1000; // 60 minutes

/**
 * Decide whether to wrap the CLI with `script` for TTY emulation.
 *
 * `script` fails with "tcgetattr/ioctl: Operation not supported on socket"
 * when the server process has no controlling TTY (launchd, systemd, Docker,
 * IDE-spawned servers). Non-interactive flag-driven invocation of claude/
 * ollama/gemini works fine without a PTY, so default behavior ("auto") is
 * to wrap only when the host process has a real TTY attached.
 *
 * Exported for tests. Reads CHAT_CLI_TTY_WRAP directly from process.env
 * rather than loadConfig() so the spawner stays decoupled from config setup
 * (which tests don't always initialize).
 */
export function shouldWrapTty(mode?: TtyWrapMode, isStdoutTty?: boolean): boolean {
  const resolved: TtyWrapMode =
    mode ?? ((process.env.CHAT_CLI_TTY_WRAP as TtyWrapMode | undefined) ?? 'auto');
  if (resolved === 'always') return true;
  if (resolved === 'never') return false;
  return Boolean(isStdoutTty ?? process.stdout.isTTY);
}

/**
 * Detect the current platform for script command wrapping.
 */
export function detectPlatform(): Platform {
  const p = osPlatform();
  return p === 'darwin' ? 'darwin' : 'linux';
}

/**
 * Escape a string for safe inclusion in a POSIX shell command.
 * Uses single-quote escaping: wraps in ' and escapes internal ' as '\''
 */
function shellEscape(s: string): string {
  return "'" + s.replace(/'/g, "'\\''") + "'";
}

/**
 * Build the `script` command for TTY emulation.
 *
 * macOS/BSD: `script -q /dev/null <cmd> <args...>`
 * Linux:     `script -qc "<cmd> <args...>" /dev/null`
 */
export function buildScriptCommand(
  command: string,
  args: string[],
  platform: Platform,
): { command: string; args: string[] } {
  if (platform === 'darwin') {
    return {
      command: 'script',
      args: ['-q', '/dev/null', command, ...args],
    };
  }

  // Linux: -qc requires the full command as a single string
  // Shell-escape each token to prevent injection via user-provided args
  const fullCommand = [command, ...args].map(shellEscape).join(' ');
  return {
    command: 'script',
    args: ['-qc', fullCommand, '/dev/null'],
  };
}

/**
 * Spawn a CLI subprocess with TTY wrapping, timeout management,
 * and optional stdin piping.
 *
 * Features:
 * - Platform-specific TTY emulation via `script`
 * - Activity timeout (heartbeat): resets on each stdout line
 * - Hard cap timeout: kills process unconditionally
 * - Abort signal support for client disconnect cleanup
 * - Line-by-line stdout streaming via callback
 *
 * @param options - Spawn configuration
 * @returns Promise resolving to exit code, stdout, and stderr
 */
export function spawnCli(options: SpawnOptions): Promise<SpawnResult> {
  const {
    command,
    args,
    env,
    stdin,
    activityTimeoutMs = DEFAULT_ACTIVITY_TIMEOUT_MS,
    hardCapTimeoutMs = DEFAULT_HARD_CAP_TIMEOUT_MS,
    onStdoutLine,
    signal,
  } = options;

  return new Promise<SpawnResult>((resolve) => {
    // Wrap with `script` for TTY emulation only when it will actually work.
    // In non-TTY server contexts (launchd, systemd, Docker) `script` aborts
    // with "tcgetattr/ioctl: Operation not supported on socket" before the
    // CLI ever runs. See shouldWrapTty().
    let execCommand = command;
    let execArgs = args;
    if (shouldWrapTty()) {
      const platform = detectPlatform();
      const wrapped = buildScriptCommand(command, args, platform);
      execCommand = wrapped.command;
      execArgs = wrapped.args;
    }

    const child = nodeSpawn(execCommand, execArgs, {
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let stdoutBuffer = '';

    // Activity timeout: resets on each stdout data event
    let activityTimer: ReturnType<typeof setTimeout> | null = null;

    function resetActivityTimer() {
      if (activityTimer) clearTimeout(activityTimer);
      activityTimer = setTimeout(() => {
        child.kill('SIGTERM');
      }, activityTimeoutMs);
    }

    // Hard cap timeout: kills process unconditionally
    const hardCapTimer = setTimeout(() => {
      child.kill('SIGKILL');
    }, hardCapTimeoutMs);

    // Start the activity timer
    resetActivityTimer();

    // Handle stdin piping
    if (stdin) {
      child.stdin.write(stdin);
      child.stdin.end();
    }

    // Handle abort signal (client disconnect)
    let onAbort: (() => void) | null = null;
    if (signal) {
      onAbort = () => {
        child.kill('SIGTERM');
      };
      if (signal.aborted) {
        child.kill('SIGTERM');
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    // Stream stdout line-by-line
    child.stdout.on('data', (chunk: Buffer) => {
      const text = chunk.toString();
      stdout += text;
      resetActivityTimer();

      if (onStdoutLine) {
        stdoutBuffer += text;
        const lines = stdoutBuffer.split('\n');
        // Keep the last incomplete line in the buffer
        stdoutBuffer = lines.pop() ?? '';
        for (const line of lines) {
          if (line.length > 0) {
            onStdoutLine(line);
          }
        }
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
      resetActivityTimer();
    });

    child.on('error', (err) => {
      if (activityTimer) clearTimeout(activityTimer);
      clearTimeout(hardCapTimer);
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
      resolve({ exitCode: 1, stdout, stderr: err.message });
    });

    child.on('close', (code: number | null) => {
      // Flush any remaining buffered content
      if (onStdoutLine && stdoutBuffer.length > 0) {
        onStdoutLine(stdoutBuffer);
        stdoutBuffer = '';
      }

      // Clear timers and abort listener
      if (activityTimer) clearTimeout(activityTimer);
      clearTimeout(hardCapTimer);
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);

      resolve({
        exitCode: code ?? 1,
        stdout,
        stderr,
      });
    });
  });
}
