import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { McpPool } from '../../../src/mcp/pool/mcp-pool.js';
import type { PoolHealthStats } from '../../../src/mcp/types.js';

// Mock logger to avoid config loading in tests
vi.mock('../../../src/lib/logger.js', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

// Mock PoolSlot to avoid real child processes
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

    onExit(handler: (code: number | null, signal: string | null) => void) {
      this._exitHandler = handler;
    }

    // Simulate writing to child: auto-respond with initialize result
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
        const response = JSON.stringify({
          jsonrpc: '2.0',
          id: parsed.id,
          result: { content: [{ type: 'text', text: '[]' }] },
        });
        const handler = this._stdoutHandler;
        queueMicrotask(() => handler(Buffer.from(response + '\n')));
      }
    }

    onStdout(handler: (data: Buffer) => void) {
      this._stdoutHandler = handler;
    }

    onStderr(_handler: (data: Buffer) => void) {}

    simulateCrash() {
      if (this._exitHandler) {
        this._exitHandler(1, null);
      }
    }
  }

  return { PoolSlot: MockPoolSlot };
});

describe('McpPool', () => {
  let pool: McpPool;

  beforeEach(async () => {
    vi.useFakeTimers();
    pool = new McpPool({
      poolSize: 2,
      maxWaiters: 5,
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

  it('should start with all slots available', () => {
    const stats = pool.getHealthStats();
    expect(stats.available).toBe(2);
    expect(stats.busy).toBe(0);
    expect(stats.dead).toBe(0);
    expect(stats.poolSize).toBe(2);
  });

  it('should acquire a slot and mark it busy', async () => {
    const handle = await pool.acquire('/workspace/test');
    const stats = pool.getHealthStats();
    expect(stats.available).toBe(1);
    expect(stats.busy).toBe(1);
    expect(handle).toBeDefined();
    expect(handle.slotIndex).toBeGreaterThanOrEqual(0);
  });

  it('should release a slot back to available', async () => {
    const handle = await pool.acquire('/workspace/test');
    await pool.release(handle);
    const stats = pool.getHealthStats();
    expect(stats.available).toBe(2);
    expect(stats.busy).toBe(0);
  });

  it('should queue waiters when all slots are busy', async () => {
    const h1 = await pool.acquire('/workspace/test');
    const h2 = await pool.acquire('/workspace/test');

    const acquirePromise = pool.acquire('/workspace/test');
    const stats = pool.getHealthStats();
    expect(stats.waitQueueDepth).toBe(1);

    await pool.release(h1);
    await vi.advanceTimersByTimeAsync(10);

    const h3 = await acquirePromise;
    expect(h3).toBeDefined();

    await pool.release(h2);
    await pool.release(h3);
  });

  it('should reject when wait queue is full', async () => {
    const handles = [];
    for (let i = 0; i < 2; i++) {
      handles.push(await pool.acquire('/workspace/test'));
    }
    // Fill wait queue (5 max) — suppress rejections from shutdown cleanup
    for (let i = 0; i < 5; i++) {
      pool.acquire('/workspace/test').catch(() => {});
    }

    // Next should fail immediately (queue full)
    await expect(pool.acquire('/workspace/test')).rejects.toThrow(/exhausted/i);

    for (const h of handles) {
      await pool.release(h);
    }
  });

  it('should report health stats correctly', () => {
    const stats: PoolHealthStats = pool.getHealthStats();
    expect(stats).toEqual({
      available: 2,
      busy: 0,
      dead: 0,
      waitQueueDepth: 0,
      poolSize: 2,
    });
  });

  it('should dispatch a tool call through acquire/release cycle', async () => {
    const handle = await pool.acquire('/workspace/test');
    const result = await pool.dispatchToolCall(handle, 'find_symbol', { symbolName: 'test' });
    expect(result).toBeDefined();
    await pool.release(handle);
  });

  it('should include grammarsDir in the initialize params sent to the worker', async () => {
    // The pool was created with grammarsDir: '/tmp/grammars' in beforeEach.
    // Capture the raw write calls on the first available slot by temporarily
    // wrapping the MockPoolSlot's write method after pool.start().
    //
    // Approach: intercept via PoolSlot (already mocked). We acquire a handle and
    // check that the captured initialize JSON-RPC request included the correct param.
    const { PoolSlot } = await import('../../../src/mcp/pool/pool-slot.js');
    const MockPoolSlotClass = PoolSlot as unknown as { new (index: number, workerPath: string): { write: (msg: string) => void; [key: string]: unknown } };

    // Build a fresh pool (separate from the beforeEach pool) so we can spy on writes cleanly.
    const capturedWrites: string[] = [];
    const originalWrite = MockPoolSlotClass.prototype.write;
    MockPoolSlotClass.prototype.write = function (msg: string) {
      capturedWrites.push(msg);
      return originalWrite.call(this, msg);
    };

    const testPool = new McpPool({
      poolSize: 1,
      maxWaiters: 2,
      acquireTimeoutMs: 5000,
      workerPath: '/fake/worker.js',
      grammarsDir: '/tmp/grammars',
    });
    await testPool.start();
    await testPool.acquire('/workspace/test');

    // Restore the prototype method
    MockPoolSlotClass.prototype.write = originalWrite;

    // Find the initialize request among captured writes
    const initializeMsg = capturedWrites.find((msg) => {
      try {
        const parsed = JSON.parse(msg);
        return parsed.method === 'initialize';
      } catch {
        return false;
      }
    });

    expect(initializeMsg).toBeDefined();
    const parsed = JSON.parse(initializeMsg!);
    expect(parsed.params).toBeDefined();
    expect(parsed.params.grammarsDir).toBe('/tmp/grammars');

    await testPool.shutdown();
  });

  it('should shutdown cleanly', async () => {
    await pool.shutdown();
    const stats = pool.getHealthStats();
    expect(stats.available).toBe(0);
    expect(stats.dead).toBe(2);
  });
});
