import { PoolSlot } from './pool-slot.js';
import { WaitQueue } from './wait-queue.js';
import {
  serializeRequest,
  serializeNotification,
  parseJsonRpcMessage,
} from '../server/json-rpc.js';
import { logger } from '../../lib/logger.js';
import type {
  PoolHealthStats,
  McpToolCallResult,
  JsonRpcResponse,
} from '../types.js';

export interface McpPoolOptions {
  poolSize: number;
  maxWaiters: number;
  acquireTimeoutMs: number;
  workerPath: string;
  grammarsDir: string;
}

export interface PoolHandle {
  slotIndex: number;
}

const INITIALIZE_TIMEOUT_MS = 5000;

export class McpPool {
  private readonly slots: PoolSlot[];
  private readonly waitQueue: WaitQueue;
  private readonly options: McpPoolOptions;
  private nextRequestId = 1;
  private pendingResponses = new Map<
    number | string,
    { resolve: (value: unknown) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private running = false;

  constructor(options: McpPoolOptions) {
    this.options = options;
    this.waitQueue = new WaitQueue(options.maxWaiters);
    this.slots = Array.from(
      { length: options.poolSize },
      (_, i) => new PoolSlot(i, options.workerPath),
    );
  }

  /**
   * Start the pool — spawn all child processes.
   */
  async start(): Promise<void> {
    this.running = true;
    await Promise.all(
      this.slots.map(async (slot) => {
        await slot.spawn();
        this.attachSlotHandlers(slot);
      }),
    );
  }

  /**
   * Attach stdout and exit handlers to a slot.
   */
  private attachSlotHandlers(slot: PoolSlot): void {
    let buffer = '';

    slot.onStdout((data: Buffer) => {
      buffer += data.toString();
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const msg = parseJsonRpcMessage(trimmed) as JsonRpcResponse;
          if ('id' in msg && msg.id !== undefined && msg.id !== null) {
            const pending = this.pendingResponses.get(msg.id);
            if (pending) {
              clearTimeout(pending.timer);
              this.pendingResponses.delete(msg.id);
              if ('error' in msg && msg.error) {
                pending.reject(new Error(msg.error.message));
              } else {
                pending.resolve(msg.result);
              }
            }
          }
        } catch (err) {
          logger.debug(
            { slotIndex: slot.index, line: trimmed, err },
            'mcp-pool slot unparseable stdout line',
          );
        }
      }
    });

    slot.onStderr((data: Buffer) => {
      const text = data.toString().trim();
      if (text) {
        logger.warn({ slotIndex: slot.index, stderr: text }, 'mcp-pool slot stderr');
      }
    });

    slot.onExit((code, signal) => {
      if (!this.running) return;
      logger.error(
        { slotIndex: slot.index, code, signal },
        'mcp-pool slot exited unexpectedly',
      );
      slot.recordCrash();

      if (slot.shouldMarkDead()) {
        logger.error(
          { slotIndex: slot.index },
          'mcp-pool slot permanently dead after repeated crashes',
        );
        slot.markDead();
        return;
      }

      // Respawn with exponential backoff
      const backoff = slot.getBackoffMs(slot.crashCount - 1);
      setTimeout(async () => {
        if (!this.running) return;
        try {
          await slot.spawn();
          this.attachSlotHandlers(slot);
          // Don't reset crash history here — the 3-crashes-in-5-min window
          // must track crashes across respawns
          // Wake a waiter if any
          this.waitQueue.wake();
        } catch (err) {
          logger.error(
            { slotIndex: slot.index, err },
            'mcp-pool slot respawn failed',
          );
          slot.markDead();
        }
      }, backoff);
    });
  }

  /**
   * Acquire a pool slot for a workspace path.
   * Sends an initialize message and waits for acknowledgement.
   *
   * Uses a retry loop so that if a concurrent acquire() claims the slot
   * before this waiter resumes, the waiter re-enqueues rather than throwing.
   */
  async acquire(workspacePath: string): Promise<PoolHandle> {
    while (true) {
      const slot = this.slots.find((s) => s.state === 'available');

      if (slot) {
        slot.markBusy();
        logger.debug({ slotIndex: slot.index, workspacePath }, 'mcp-pool slot acquired');
        await this.sendInitialize(slot, workspacePath);
        return { slotIndex: slot.index };
      }

      // No available slot — queue the waiter. A concurrent acquire() may claim
      // the freed slot before this waiter resumes, so we loop rather than throw.
      logger.debug(
        { workspacePath, waitQueueDepth: this.waitQueue.depth },
        'mcp-pool acquire waiting for available slot',
      );
      await this.waitQueue.enqueue(this.options.acquireTimeoutMs);
    }
  }

  /**
   * Send initialize JSON-RPC to a slot and wait for ack.
   */
  private async sendInitialize(slot: PoolSlot, repoPath: string): Promise<void> {
    const id = this.nextRequestId++;
    const message = serializeRequest(id, 'initialize', {
      repoPath,
      grammarsDir: this.options.grammarsDir,
    });

    try {
      await this.sendAndWait(slot, id, message, INITIALIZE_TIMEOUT_MS);
    } catch {
      // Warn but don't fail —
      logger.warn(
        { slotIndex: slot.index, repoPath },
        'mcp-pool slot initialize timeout',
      );
    }
  }

  /**
   * Dispatch a tool call to an acquired slot.
   */
  async dispatchToolCall(
    handle: PoolHandle,
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<McpToolCallResult> {
    const slot = this.slots[handle.slotIndex];
    if (!slot || slot.state !== 'busy') {
      throw new Error(`Slot ${handle.slotIndex} is not in busy state`);
    }

    const id = this.nextRequestId++;
    const message = serializeRequest(id, 'tools/call', {
      name: toolName,
      arguments: args,
    });

    const result = await this.sendAndWait(slot, id, message, 30_000);
    return result as McpToolCallResult;
  }

  /**
   * Release a slot back to the pool and send reset notification.
   */
  async release(handle: PoolHandle): Promise<void> {
    const slot = this.slots[handle.slotIndex];
    if (!slot) return;

    // Send reset notification (no response expected)
    const notification = serializeNotification('reset', {});
    slot.write(notification);

    slot.markAvailable();

    // Wake the oldest waiter
    this.waitQueue.wake();
  }

  /**
   * Send a message and wait for the response by id.
   */
  private sendAndWait(
    slot: PoolSlot,
    id: number | string,
    message: string,
    timeoutMs: number,
  ): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingResponses.delete(id);
        reject(new Error(`JSON-RPC response timeout after ${timeoutMs}ms`));
      }, timeoutMs);

      this.pendingResponses.set(id, { resolve, reject, timer });
      slot.write(message);
    });
  }

  /**
   * Get pool health stats.
   */
  getHealthStats(): PoolHealthStats {
    let available = 0;
    let busy = 0;
    let dead = 0;

    for (const slot of this.slots) {
      switch (slot.state) {
        case 'available':
          available++;
          break;
        case 'busy':
          busy++;
          break;
        case 'dead':
          dead++;
          break;
        case 'respawning':
          // Count as busy during respawn
          busy++;
          break;
      }
    }

    return {
      available,
      busy,
      dead,
      waitQueueDepth: this.waitQueue.depth,
      poolSize: this.options.poolSize,
    };
  }

  /**
   * Gracefully shut down the pool.
   */
  async shutdown(): Promise<void> {
    this.running = false;
    this.waitQueue.clear();

    // Clear pending responses
    for (const [id, pending] of this.pendingResponses) {
      clearTimeout(pending.timer);
      pending.reject(new Error('Pool shutting down'));
    }
    this.pendingResponses.clear();

    // Kill all slots and mark them dead
    for (const slot of this.slots) {
      slot.markDead();
    }
  }
}
