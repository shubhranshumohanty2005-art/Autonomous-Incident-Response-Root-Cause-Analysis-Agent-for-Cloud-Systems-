import { Redis } from 'ioredis';

export interface RedisSetOptions {
  ex?: number;
  px?: number;
  nx?: boolean;
}

/** Minimal async Redis interface shared across auth, rate limiting, idempotency, and tests. */
export interface RedisLike {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, options?: RedisSetOptions): Promise<'OK' | null>;
  del(...keys: string[]): Promise<number>;
  exists(...keys: string[]): Promise<number>;
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
  ttl(key: string): Promise<number>;
  pttl(key: string): Promise<number>;
  sadd(key: string, ...members: string[]): Promise<number>;
  srem(key: string, ...members: string[]): Promise<number>;
  smembers(key: string): Promise<string[]>;
  ping(): Promise<string>;
  quit(): Promise<string>;
}

export class IoRedisAdapter implements RedisLike {
  public readonly client: Redis;

  constructor(url: string) {
    this.client = new Redis(url, {
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
      lazyConnect: true,
    });
  }

  public async connect(): Promise<void> {
    if (this.client.status === 'wait') {
      await this.client.connect();
    }
  }

  public async get(key: string): Promise<string | null> {
    return this.client.get(key);
  }

  public async set(
    key: string,
    value: string,
    options?: RedisSetOptions,
  ): Promise<'OK' | null> {
    if (options?.ex !== undefined && options.nx) {
      return this.client.set(key, value, 'EX', options.ex, 'NX');
    }
    if (options?.px !== undefined && options.nx) {
      return this.client.set(key, value, 'PX', options.px, 'NX');
    }
    if (options?.ex !== undefined) {
      return this.client.set(key, value, 'EX', options.ex);
    }
    if (options?.px !== undefined) {
      return this.client.set(key, value, 'PX', options.px);
    }
    if (options?.nx) {
      return this.client.set(key, value, 'NX');
    }
    return this.client.set(key, value);
  }

  public async del(...keys: string[]): Promise<number> {
    if (keys.length === 0) return 0;
    return this.client.del(...keys);
  }

  public async exists(...keys: string[]): Promise<number> {
    if (keys.length === 0) return 0;
    return this.client.exists(...keys);
  }

  public async incr(key: string): Promise<number> {
    return this.client.incr(key);
  }

  public async expire(key: string, seconds: number): Promise<number> {
    return this.client.expire(key, seconds);
  }

  public async ttl(key: string): Promise<number> {
    return this.client.ttl(key);
  }

  public async pttl(key: string): Promise<number> {
    return this.client.pttl(key);
  }

  public async sadd(key: string, ...members: string[]): Promise<number> {
    if (members.length === 0) return 0;
    return this.client.sadd(key, ...members);
  }

  public async srem(key: string, ...members: string[]): Promise<number> {
    if (members.length === 0) return 0;
    return this.client.srem(key, ...members);
  }

  public async smembers(key: string): Promise<string[]> {
    return this.client.smembers(key);
  }

  public async ping(): Promise<string> {
    return this.client.ping();
  }

  public async quit(): Promise<string> {
    return this.client.quit();
  }
}

export async function checkRedisReady(redis: RedisLike): Promise<'up' | 'down'> {
  try {
    const res = await redis.ping();
    return res.toUpperCase() === 'PONG' ? 'up' : 'down';
  } catch {
    return 'down';
  }
}
