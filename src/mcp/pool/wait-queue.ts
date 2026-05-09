interface Waiter {
  resolve: () => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Bounded FIFO wait queue for pool acquire requests.
 * Rejects immediately when maxWaiters is reached.
 */
export class WaitQueue {
  private readonly queue: Waiter[] = [];
  private readonly maxWaiters: number;

  constructor(maxWaiters: number) {
    this.maxWaiters = maxWaiters;
  }

  get depth(): number {
    return this.queue.length;
  }

  /**
   * Enqueue a waiter that resolves when wake() is called.
   * Rejects on timeout or if the queue is full.
   */
  enqueue(timeoutMs: number): Promise<void> {
    if (this.queue.length >= this.maxWaiters) {
      throw new Error(
        `MCP pool exhausted: ${this.maxWaiters} waiters queued`,
      );
    }

    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.queue.findIndex((w) => w.resolve === resolve);
        if (idx !== -1) {
          this.queue.splice(idx, 1);
        }
        reject(new Error(`MCP pool acquire timeout after ${timeoutMs}ms`));
      }, timeoutMs);

      this.queue.push({ resolve, reject, timer });
    });
  }

  /**
   * Wake the oldest waiter in the queue.
   */
  wake(): void {
    const waiter = this.queue.shift();
    if (waiter) {
      clearTimeout(waiter.timer);
      waiter.resolve();
    }
  }

  /**
   * Clear all waiters, rejecting each with an error.
   */
  clear(): void {
    while (this.queue.length > 0) {
      const waiter = this.queue.shift()!;
      clearTimeout(waiter.timer);
      waiter.reject(new Error('Wait queue cleared'));
    }
  }
}
