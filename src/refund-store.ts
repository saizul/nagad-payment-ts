/**
 * Persistence for the duplicate-refund guard.
 *
 * `acquire` must be atomic: it returns true only for the first caller for a
 * key. Use something like Redis `SET key 1 NX PX ttl` or a unique database
 * row when you run more than one process.
 */
export interface RefundStore {
  acquire(key: string, ttlMs: number): Promise<boolean> | boolean;
  release(key: string): Promise<void> | void;
}

export class MemoryRefundStore implements RefundStore {
  private readonly entries = new Map<string, number>();
  constructor(private readonly now: () => number = Date.now) {}

  acquire(key: string, ttlMs: number): boolean {
    const expiresAt = this.entries.get(key);
    if (expiresAt !== undefined && expiresAt > this.now()) return false;
    this.entries.set(key, this.now() + ttlMs);
    return true;
  }

  release(key: string): void {
    this.entries.delete(key);
  }

  get size(): number {
    return this.entries.size;
  }
}
