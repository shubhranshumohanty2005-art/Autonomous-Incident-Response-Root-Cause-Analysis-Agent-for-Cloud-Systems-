export interface ExecutionRecord {
  status: 'verified' | 'unrecovered' | 'failed' | 'cancelled';
  summary: string;
  executedAt?: string;
  verifiedAt?: string;
  reasonCode?: string;
}

/** Tracks completed idempotency keys so double-clicks / retries NEVER execute twice. */
export interface IdempotencyStore {
  get(key: string): Promise<ExecutionRecord | null>;
  set(key: string, record: ExecutionRecord, ttlSeconds: number): Promise<void>;
}

export class InMemoryIdempotencyStore implements IdempotencyStore {
  private readonly entries = new Map<string, { record: ExecutionRecord; expiresAt: number }>();

  public async get(key: string): Promise<ExecutionRecord | null> {
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.entries.delete(key);
      return null;
    }
    return entry.record;
  }

  public async set(key: string, record: ExecutionRecord, ttlSeconds: number): Promise<void> {
    this.entries.set(key, {
      record,
      expiresAt: Date.now() + ttlSeconds * 1000,
    });
  }
}

/** Per-(orgId, service) exclusive lock ensuring two remediations never race on one service. */
export interface ServiceLockManager {
  acquire(lockKey: string, ttlSeconds: number): Promise<boolean>;
  release(lockKey: string): Promise<void>;
}

export class InMemoryServiceLockManager implements ServiceLockManager {
  private readonly locks = new Map<string, number>();

  public async acquire(lockKey: string, ttlSeconds: number): Promise<boolean> {
    const now = Date.now();
    const existing = this.locks.get(lockKey);
    if (existing !== undefined && existing > now) {
      return false;
    }
    this.locks.set(lockKey, now + ttlSeconds * 1000);
    return true;
  }

  public async release(lockKey: string): Promise<void> {
    this.locks.delete(lockKey);
  }
}
