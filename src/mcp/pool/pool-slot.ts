import { fork, type ChildProcess } from 'node:child_process';
import type { PoolSlotState } from '../types.js';

/**
 * Explicit allowlist of env vars passed to MCP worker child processes.
 *
 * SECURITY: Uses the same allowlist pattern as src/chat/env-allowlist.ts.
 * DATABASE_URL, REDIS_URL, and all other secrets are stripped — the MCP
 * worker has no DB or Redis access and must never inherit those credentials.
 *
 * OLLAMA_URL is included because the map_reduce_context tool calls Ollama
 * directly over HTTP. INDEXES_DIR allows overriding the SQLite index path.
 */
const MCP_WORKER_ENV_ALLOWLIST = [
  'HOME',
  'PATH',
  'NODE_ENV',
  'LANG',
  'LC_ALL',
  'TMPDIR',
  'TEMP',
  'TMP',
  'LOG_LEVEL',   // honor parent's log level in worker pino logger
  'OLLAMA_URL',  // map_reduce_context tool HTTP calls to Ollama API
  'INDEXES_DIR', // SQLite index directory (find_references, get_dependencies)
] as const;

function buildMcpWorkerEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of MCP_WORKER_ENV_ALLOWLIST) {
    const val = process.env[key];
    if (val !== undefined) env[key] = val;
  }
  return env;
}

const BACKOFF_BASE_MS = 1000;
const BACKOFF_CAP_MS = 30_000;
const CRASH_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
const MAX_CRASHES_IN_WINDOW = 3;

export class PoolSlot {
  readonly index: number;
  private readonly workerPath: string;
  private process: ChildProcess | null = null;
  private _state: PoolSlotState = 'available';
  private crashTimestamps: number[] = [];

  constructor(index: number, workerPath: string) {
    this.index = index;
    this.workerPath = workerPath;
  }

  get state(): PoolSlotState {
    return this._state;
  }

  get pid(): number {
    return this.process?.pid ?? -1;
  }

  get childProcess(): ChildProcess | null {
    return this.process;
  }

  get crashCount(): number {
    return this.crashTimestamps.length;
  }

  /**
   * Spawn (or re-spawn) the child process.
   */
  async spawn(): Promise<void> {
    this._state = 'respawning';
    this.process = fork(this.workerPath, [], {
      stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
      silent: true,
      env: buildMcpWorkerEnv(),
    });
    this._state = 'available';
  }

  /**
   * Kill the current child process.
   */
  kill(): void {
    if (this.process) {
      this.process.kill('SIGTERM');
      this.process = null;
    }
  }

  markBusy(): void {
    this._state = 'busy';
  }

  markAvailable(): void {
    this._state = 'available';
  }

  markDead(): void {
    this._state = 'dead';
    this.kill();
  }

  /**
   * Record a crash timestamp.
   */
  recordCrash(): void {
    this.crashTimestamps.push(Date.now());
  }

  /**
   * Check if the slot should be permanently marked dead.
   * True if >= MAX_CRASHES_IN_WINDOW crashes occurred within CRASH_WINDOW_MS.
   */
  shouldMarkDead(): boolean {
    const now = Date.now();
    const recentCrashes = this.crashTimestamps.filter(
      (ts) => now - ts < CRASH_WINDOW_MS,
    );
    return recentCrashes.length >= MAX_CRASHES_IN_WINDOW;
  }

  /**
   * Calculate exponential backoff delay for respawn.
   * 1s base, doubling, capped at 30s.
   */
  getBackoffMs(attempt: number): number {
    return Math.min(BACKOFF_BASE_MS * Math.pow(2, attempt), BACKOFF_CAP_MS);
  }

  /**
   * Reset crash history (called on successful respawn).
   */
  resetCrashHistory(): void {
    this.crashTimestamps = [];
  }

  /**
   * Register an event handler for child process exit.
   */
  onExit(handler: (code: number | null, signal: string | null) => void): void {
    this.process?.on('exit', handler);
  }

  /**
   * Write a message to the child process stdin.
   */
  write(message: string): void {
    this.process?.stdin?.write(message + '\n');
  }

  /**
   * Register a handler for stdout data from the child process.
   */
  onStdout(handler: (data: Buffer) => void): void {
    this.process?.stdout?.on('data', handler);
  }

  /**
   * Register a handler for stderr data from the child process.
   */
  onStderr(handler: (data: Buffer) => void): void {
    this.process?.stderr?.on('data', handler);
  }
}
