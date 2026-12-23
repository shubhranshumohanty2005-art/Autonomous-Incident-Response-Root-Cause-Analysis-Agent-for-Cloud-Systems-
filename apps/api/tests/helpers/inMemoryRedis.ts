import type { RedisLike, RedisSetOptions } from '../../src/lib/redis.js';

interface Entry {
  value: string;
  expiresAt: number | null;
}

/**
 * Deterministic in-memory Redis implementation supporting TTL, NX, INCR, sets, and time control
 * so unit & integration tests can verify expiry, lockouts, cooldowns, and replay resistance
 * without requiring an external Redis server.
 */
export class InMemoryRedis implements RedisLike {
  private readonly store = new Map<string, Entry>();
  private readonly sets = new Map<string, { members: Set<string>; expiresAt: number | null }>();
  public nowMs: () => number = () => Date.now();

  private isExpired(expiresAt: number | null): boolean {
    return expiresAt !== null && this.nowMs() >= expiresAt;
  }

  private pruneKey(key: string): void {
    const entry = this.store.get(key);
    if (entry && this.isExpired(entry.expiresAt)) {
      this.store.delete(key);
    }
    const setEntry = this.sets.get(key);
    if (setEntry && this.isExpired(setEntry.expiresAt)) {
      this.sets.delete(key);
    }
  }

  public advanceMs(ms: number): void {
    const current = this.nowMs();
    this.nowMs = () => current + ms;
  }

  public snapshotKeys(): string[] {
    for (const key of [...this.store.keys()]) {
      this.pruneKey(key);
    }
    return [...this.store.keys()];
  }

  public rawGet(key: string): string | null {
    this.pruneKey(key);
    return this.store.get(key)?.value ?? null;
  }

  public async get(key: string): Promise<string | null> {
    this.pruneKey(key);
    return this.store.get(key)?.value ?? null;
  }

  public async set(key: string, value: string, options?: RedisSetOptions): Promise<'OK' | null> {
    this.pruneKey(key);
    if (options?.nx && this.store.has(key)) {
      return null;
    }
    let expiresAt: number | null = null;
    if (options?.px !== undefined) {
      expiresAt = this.nowMs() + options.px;
    } else if (options?.ex !== undefined) {
      expiresAt = this.nowMs() + options.ex * 1000;
    }
    this.store.set(key, { value, expiresAt });
    return 'OK';
  }

  public async del(...keys: string[]): Promise<number> {
    let removed = 0;
    for (const key of keys) {
      this.pruneKey(key);
      if (this.store.delete(key)) removed += 1;
      if (this.sets.delete(key)) removed += 1;
    }
    return removed;
  }

  public async exists(...keys: string[]): Promise<number> {
    let count = 0;
    for (const key of keys) {
      this.pruneKey(key);
      if (this.store.has(key) || this.sets.has(key)) count += 1;
    }
    return count;
  }

  public async incr(key: string): Promise<number> {
    this.pruneKey(key);
    const existing = this.store.get(key);
    const current = existing ? Number(existing.value) : 0;
    const next = current + 1;
    this.store.set(key, { value: String(next), expiresAt: existing?.expiresAt ?? null });
    return next;
  }

  public async expire(key: string, seconds: number): Promise<number> {
    this.pruneKey(key);
    const expiresAt = this.nowMs() + seconds * 1000;
    const entry = this.store.get(key);
    if (entry) {
      entry.expiresAt = expiresAt;
      return 1;
    }
    const setEntry = this.sets.get(key);
    if (setEntry) {
      setEntry.expiresAt = expiresAt;
      return 1;
    }
    return 0;
  }

  public async ttl(key: string): Promise<number> {
    const ms = await this.pttl(key);
    if (ms < 0) return ms;
    return Math.ceil(ms / 1000);
  }

  public async pttl(key: string): Promise<number> {
    this.pruneKey(key);
    const entry = this.store.get(key);
    if (entry) {
      if (entry.expiresAt === null) return -1;
      return Math.max(0, entry.expiresAt - this.nowMs());
    }
    const setEntry = this.sets.get(key);
    if (setEntry) {
      if (setEntry.expiresAt === null) return -1;
      return Math.max(0, setEntry.expiresAt - this.nowMs());
    }
    return -2;
  }

  public async sadd(key: string, ...members: string[]): Promise<number> {
    this.pruneKey(key);
    let setEntry = this.sets.get(key);
    if (!setEntry) {
      setEntry = { members: new Set<string>(), expiresAt: null };
      this.sets.set(key, setEntry);
    }
    let added = 0;
    for (const member of members) {
      if (!setEntry.members.has(member)) {
        setEntry.members.add(member);
        added += 1;
      }
    }
    return added;
  }

  public async srem(key: string, ...members: string[]): Promise<number> {
    this.pruneKey(key);
    const setEntry = this.sets.get(key);
    if (!setEntry) return 0;
    let removed = 0;
    for (const member of members) {
      if (setEntry.members.delete(member)) removed += 1;
    }
    return removed;
  }

  public async smembers(key: string): Promise<string[]> {
    this.pruneKey(key);
    return [...(this.sets.get(key)?.members ?? [])];
  }

  public async ping(): Promise<string> {
    return 'PONG';
  }

  public async quit(): Promise<string> {
    this.store.clear();
    this.sets.clear();
    return 'OK';
  }
}
