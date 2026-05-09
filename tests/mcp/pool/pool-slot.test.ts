import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { PoolSlot } from '../../../src/mcp/pool/pool-slot.js';
import type { PoolSlotState } from '../../../src/mcp/types.js';

// Mock child_process.fork
vi.mock('node:child_process', () => {
  const EventEmitter = require('node:events');

  function createMockProcess() {
    const proc = new EventEmitter();
    proc.stdin = { write: vi.fn() };
    proc.stdout = new EventEmitter();
    proc.stderr = new EventEmitter();
    proc.kill = vi.fn();
    proc.pid = Math.floor(Math.random() * 10000);
    proc.connected = true;
    return proc;
  }

  return {
    fork: vi.fn(() => createMockProcess()),
  };
});

describe('PoolSlot', () => {
  let slot: PoolSlot;
  const workerPath = '/path/to/mcp-worker.js';

  beforeEach(() => {
    vi.useFakeTimers();
    slot = new PoolSlot(0, workerPath);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('should start in available state after spawn', async () => {
    await slot.spawn();
    expect(slot.state).toBe('available');
  });

  it('should transition to busy on acquire', async () => {
    await slot.spawn();
    slot.markBusy();
    expect(slot.state).toBe('busy');
  });

  it('should transition back to available on release', async () => {
    await slot.spawn();
    slot.markBusy();
    slot.markAvailable();
    expect(slot.state).toBe('available');
  });

  it('should track crash count', async () => {
    await slot.spawn();
    expect(slot.crashCount).toBe(0);
    slot.recordCrash();
    expect(slot.crashCount).toBe(1);
  });

  it('should mark as dead after 3 crashes in 5 minutes', async () => {
    await slot.spawn();
    slot.recordCrash();
    slot.recordCrash();
    slot.recordCrash();
    expect(slot.shouldMarkDead()).toBe(true);
  });

  it('should NOT mark dead if 3 crashes span more than 5 minutes', async () => {
    await slot.spawn();
    slot.recordCrash();
    vi.advanceTimersByTime(3 * 60 * 1000); // 3 minutes
    slot.recordCrash();
    vi.advanceTimersByTime(3 * 60 * 1000); // 3 more minutes (6 total)
    slot.recordCrash();
    // First crash was > 5 min ago, so window only has 2 recent crashes
    expect(slot.shouldMarkDead()).toBe(false);
  });

  it('should calculate exponential backoff', () => {
    expect(slot.getBackoffMs(0)).toBe(1000); // 1s base
    expect(slot.getBackoffMs(1)).toBe(2000);
    expect(slot.getBackoffMs(2)).toBe(4000);
    expect(slot.getBackoffMs(5)).toBe(30000); // capped at 30s
    expect(slot.getBackoffMs(10)).toBe(30000); // still capped
  });

  it('should reset crash history on successful spawn', async () => {
    await slot.spawn();
    slot.recordCrash();
    slot.recordCrash();
    expect(slot.crashCount).toBe(2);
    slot.resetCrashHistory();
    expect(slot.crashCount).toBe(0);
  });

  it('should mark as dead', async () => {
    await slot.spawn();
    slot.markDead();
    expect(slot.state).toBe('dead');
  });

  it('should expose slot index', () => {
    expect(slot.index).toBe(0);
  });

  it('should expose the child process pid', async () => {
    await slot.spawn();
    expect(slot.pid).toBeGreaterThan(0);
  });
});
