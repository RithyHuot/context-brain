import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { McpPool } from '../../../src/mcp/pool/mcp-pool.js';

// Mock logger
vi.mock('../../../src/lib/logger.js', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

// Re-use the PoolSlot mock that auto-responds to messages
vi.mock('../../../src/mcp/pool/pool-slot.js', () => {
  class MockPoolSlot {
    readonly index: number;
    private _state = 'available';
    private _crashTimestamps: number[] = [];
    private _exitHandler: ((code: number | null, signal: string | null) => void) | null = null;
    private _stdoutHandler: ((data: Buffer) => void) | null = null;

    constructor(index: number, _workerPath: string) {
      this.index = index;
    }

    get state() { return this._state; }
    get pid() { return 1000 + this.index; }
    get crashCount() { return this._crashTimestamps.length; }

    async spawn() { this._state = 'available'; }
    kill() {}
    markBusy() { this._state = 'busy'; }
    markAvailable() { this._state = 'available'; }
    markDead() { this._state = 'dead'; }
    recordCrash() { this._crashTimestamps.push(Date.now()); }
    shouldMarkDead() { return this._crashTimestamps.length >= 3; }
    getBackoffMs(attempt: number) { return Math.min(1000 * Math.pow(2, attempt), 30000); }
    resetCrashHistory() { this._crashTimestamps = []; }

    onExit(handler: any) { this._exitHandler = handler; }

    write(message: string) {
      const parsed = JSON.parse(message);
      if (parsed.method === 'initialize' && this._stdoutHandler) {
        const response = JSON.stringify({
          jsonrpc: '2.0',
          id: parsed.id,
          result: { repoPath: parsed.params.repoPath, language: 'typescript', manifest: {} },
        });
        const handler = this._stdoutHandler;
        queueMicrotask(() => handler(Buffer.from(response + '\n')));
      }
      if (parsed.method === 'tools/call' && this._stdoutHandler) {
        const toolName = parsed.params.name;
        let resultData: unknown;

        switch (toolName) {
          case 'workspace_info':
            resultData = { content: [{ type: 'text', text: JSON.stringify({ repoPath: '/workspace/test', language: 'typescript', manifest: {} }) }] };
            break;
          case 'find_symbol':
            resultData = { content: [{ type: 'text', text: JSON.stringify([{ path: 'src/auth.ts', line: 1, column: 0 }]) }] };
            break;
          default:
            resultData = { content: [{ type: 'text', text: '[]' }] };
        }

        const response = JSON.stringify({ jsonrpc: '2.0', id: parsed.id, result: resultData });
        const handler = this._stdoutHandler;
        queueMicrotask(() => handler(Buffer.from(response + '\n')));
      }
    }

    onStdout(handler: any) { this._stdoutHandler = handler; }
    onStderr(_handler: any) {}

    simulateCrash() {
      if (this._exitHandler) this._exitHandler(1, null);
    }
  }

  return { PoolSlot: MockPoolSlot };
});

describe('Pool Lifecycle Integration', () => {
  let pool: McpPool;

  beforeEach(async () => {
    vi.useFakeTimers();
    pool = new McpPool({
      poolSize: 2,
      maxWaiters: 10,
      acquireTimeoutMs: 5000,
      workerPath: '/fake/worker.js',
      grammarsDir: '/tmp/grammars',
    });
    await pool.start();
  });

  afterEach(async () => {
    await pool.shutdown();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('should complete a full acquire -> tool call -> release cycle', async () => {
    const handle = await pool.acquire('/workspace/test');
    expect(handle.slotIndex).toBeGreaterThanOrEqual(0);

    const result = await pool.dispatchToolCall(handle, 'workspace_info', {});
    expect(result).toBeDefined();
    expect(result.content).toBeInstanceOf(Array);
    expect(result.content[0].type).toBe('text');

    await pool.release(handle);

    const stats = pool.getHealthStats();
    expect(stats.available).toBe(2);
    expect(stats.busy).toBe(0);
  });

  it('should handle concurrent tool calls on separate slots', async () => {
    const h1 = await pool.acquire('/workspace/test');
    const h2 = await pool.acquire('/workspace/test');

    const [r1, r2] = await Promise.all([
      pool.dispatchToolCall(h1, 'find_symbol', { symbolName: 'handleAuth' }),
      pool.dispatchToolCall(h2, 'workspace_info', {}),
    ]);

    expect(r1).toBeDefined();
    expect(r2).toBeDefined();

    await pool.release(h1);
    await pool.release(h2);
  });

  it('should queue and service waiters in order', async () => {
    const h1 = await pool.acquire('/workspace/test');
    const h2 = await pool.acquire('/workspace/test');

    const order: number[] = [];
    const p3 = pool.acquire('/workspace/test').then((h) => { order.push(3); return h; });
    const p4 = pool.acquire('/workspace/test').then((h) => { order.push(4); return h; });

    await pool.release(h1);
    await vi.advanceTimersByTimeAsync(10);
    await pool.release(h2);
    await vi.advanceTimersByTimeAsync(10);

    const h3 = await p3;
    const h4 = await p4;

    expect(order).toEqual([3, 4]);

    await pool.release(h3);
    await pool.release(h4);
  });

  it('should report accurate health stats throughout lifecycle', async () => {
    expect(pool.getHealthStats()).toEqual({
      available: 2, busy: 0, dead: 0, waitQueueDepth: 0, poolSize: 2,
    });

    const h1 = await pool.acquire('/workspace/test');
    expect(pool.getHealthStats().available).toBe(1);
    expect(pool.getHealthStats().busy).toBe(1);

    const h2 = await pool.acquire('/workspace/test');
    expect(pool.getHealthStats().available).toBe(0);
    expect(pool.getHealthStats().busy).toBe(2);

    await pool.release(h1);
    expect(pool.getHealthStats().available).toBe(1);
    expect(pool.getHealthStats().busy).toBe(1);

    await pool.release(h2);
    expect(pool.getHealthStats()).toEqual({
      available: 2, busy: 0, dead: 0, waitQueueDepth: 0, poolSize: 2,
    });
  });
});
