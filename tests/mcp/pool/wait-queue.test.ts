import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { WaitQueue } from '../../../src/mcp/pool/wait-queue.js';

describe('WaitQueue', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should enqueue and resolve in FIFO order', async () => {
    const queue = new WaitQueue(10);
    const order: number[] = [];

    const p1 = queue.enqueue(30_000).then(() => order.push(1));
    const p2 = queue.enqueue(30_000).then(() => order.push(2));

    expect(queue.depth).toBe(2);

    queue.wake();
    await vi.advanceTimersByTimeAsync(0);
    queue.wake();
    await vi.advanceTimersByTimeAsync(0);

    await Promise.all([p1, p2]);
    expect(order).toEqual([1, 2]);
  });

  it('should reject when max waiters exceeded', () => {
    const queue = new WaitQueue(2);
    queue.enqueue(30_000); // waiter 1
    queue.enqueue(30_000); // waiter 2
    expect(() => queue.enqueue(30_000)).toThrow(/exhausted/i);
  });

  it('should timeout after specified ms', async () => {
    const queue = new WaitQueue(10);
    const promise = queue.enqueue(1000);

    vi.advanceTimersByTime(1001);

    await expect(promise).rejects.toThrow(/timeout/i);
    expect(queue.depth).toBe(0);
  });

  it('should report correct depth', () => {
    const queue = new WaitQueue(5);
    expect(queue.depth).toBe(0);
    queue.enqueue(30_000);
    queue.enqueue(30_000);
    expect(queue.depth).toBe(2);
  });

  it('should wake only one waiter per wake() call', async () => {
    const queue = new WaitQueue(10);
    let resolved1 = false;
    let resolved2 = false;

    queue.enqueue(30_000).then(() => { resolved1 = true; });
    queue.enqueue(30_000).then(() => { resolved2 = true; });

    queue.wake();
    await vi.advanceTimersByTimeAsync(0);

    expect(resolved1).toBe(true);
    expect(resolved2).toBe(false);
    expect(queue.depth).toBe(1);
  });

  it('should handle wake with empty queue gracefully', () => {
    const queue = new WaitQueue(10);
    expect(() => queue.wake()).not.toThrow();
  });

  it('should clear all waiters and reject them', async () => {
    const queue = new WaitQueue(10);
    const p1 = queue.enqueue(30_000);
    const p2 = queue.enqueue(30_000);

    queue.clear();

    await expect(p1).rejects.toThrow(/cleared/i);
    await expect(p2).rejects.toThrow(/cleared/i);
    expect(queue.depth).toBe(0);
  });
});
