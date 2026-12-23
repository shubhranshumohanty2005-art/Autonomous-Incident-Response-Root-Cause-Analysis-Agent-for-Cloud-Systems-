import { createHash, timingSafeEqual } from 'node:crypto';

export function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    const hashA = createHash('sha256').update(bufA).digest();
    const hashB = createHash('sha256').update(bufB).digest();
    timingSafeEqual(hashA, hashB);
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

export function extractBearerToken(headerValue: string | undefined): string | null {
  if (!headerValue) return null;
  const match = /^Bearer\s+(.+)$/i.exec(headerValue.trim());
  return match?.[1]?.trim() || null;
}
