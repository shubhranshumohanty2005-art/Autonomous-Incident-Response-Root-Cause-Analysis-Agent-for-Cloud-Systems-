import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

/** Generates a CSPRNG 6-digit numeric OTP string padded with leading zeroes. */
export function generateOtpCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, '0');
}

/** Generates a URL-safe random opaque token (hex-encoded CSPRNG bytes). */
export function generateOpaqueToken(bytes = 32): string {
  return randomBytes(bytes).toString('hex');
}

/** Computes a hex-encoded HMAC-SHA256 digest using a domain-separated pepper/secret. */
export function hmacSha256Hex(secret: string, value: string): string {
  return createHmac('sha256', secret).update(value, 'utf8').digest('hex');
}

/** Computes a hex-encoded peppered SHA-256 digest for API keys and tokens. */
export function hashWithPepper(pepper: string, value: string): string {
  return createHash('sha256').update(`${pepper}:${value}`, 'utf8').digest('hex');
}

/**
 * Constant-time string comparison using UTF-8 buffers of equal length.
 * Compares SHA-256 digests when lengths differ to avoid leaking length timing.
 */
export function safeEqualHexOrString(a: string, b: string): boolean {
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

/** Generates a new API key with the `opsp_` prefix shown strictly once at creation. */
export function generateApiKey(pepper: string): {
  plaintextKey: string;
  prefix: string;
  keyHash: string;
} {
  const randomPart = randomBytes(24).toString('base64url');
  const plaintextKey = `opsp_${randomPart}`;
  const prefix = plaintextKey.slice(0, 12);
  const keyHash = hashWithPepper(pepper, plaintextKey);
  return { plaintextKey, prefix, keyHash };
}

/** Masks an email address for generic user-facing auth responses (e.g., `a***@example.com`). */
export function maskEmail(email: string): string {
  const atIndex = email.indexOf('@');
  if (atIndex <= 0) return '***';
  const local = email.slice(0, atIndex);
  const domain = email.slice(atIndex + 1);
  const firstChar = local[0] ?? '*';
  return `${firstChar}***@${domain}`;
}
