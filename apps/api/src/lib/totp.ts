import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
} from 'node:crypto';
import { hashWithPepper, safeEqualHexOrString } from './crypto.js';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TOTP_STEP_SECONDS = 30;
const TOTP_DIGITS = 6;
const ENVELOPE_PREFIX = 'v1';

/** RFC 4648 Base32 encoding without padding. */
export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31]!;
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31]!;
  }
  return output;
}

/** RFC 4648 Base32 decoding (case-insensitive, ignores spaces and '=' padding). */
export function base32Decode(input: string): Buffer {
  const cleaned = input.toUpperCase().replace(/[\s=-]+/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];

  for (const char of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(char);
    if (idx === -1) {
      throw new Error('Invalid Base32 character in TOTP secret');
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** Generates a 160-bit CSPRNG TOTP secret encoded as Base32 (32 chars). */
export function generateTotpSecret(byteLength = 20): string {
  return base32Encode(randomBytes(byteLength));
}

/** Builds a standards-compliant otpauth:// URI for authenticator apps. */
export function buildOtpauthUri(params: {
  issuer: string;
  accountName: string;
  secretBase32: string;
  period?: number;
  digits?: number;
}): string {
  const issuer = encodeURIComponent(params.issuer);
  const label = encodeURIComponent(`${params.issuer}:${params.accountName}`);
  const period = params.period ?? TOTP_STEP_SECONDS;
  const digits = params.digits ?? TOTP_DIGITS;
  return `otpauth://totp/${label}?secret=${params.secretBase32}&issuer=${issuer}&algorithm=SHA1&digits=${digits}&period=${period}`;
}

/** Returns the current RFC 6238 integer time step counter. */
export function getTotpStep(nowMs = Date.now(), periodSeconds = TOTP_STEP_SECONDS): number {
  return Math.floor(nowMs / 1000 / periodSeconds);
}

/** Computes a 6-digit RFC 6238 TOTP code for a given Base32 secret and time step counter. */
export function computeTotpCodeForStep(
  secretBase32: string,
  step: number,
  digits = TOTP_DIGITS,
): string {
  const key = base32Decode(secretBase32);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(step));

  const digest = createHmac('sha1', key).update(counterBuf).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const binary =
    ((digest[offset]! & 0x7f) << 24) |
    ((digest[offset + 1]! & 0xff) << 16) |
    ((digest[offset + 2]! & 0xff) << 8) |
    (digest[offset + 3]! & 0xff);

  const otp = binary % 10 ** digits;
  return otp.toString().padStart(digits, '0');
}

/** Generates the current TOTP code for a timestamp (useful for testing and verification helpers). */
export function computeTotpCode(secretBase32: string, nowMs = Date.now()): string {
  return computeTotpCodeForStep(secretBase32, getTotpStep(nowMs));
}

export type VerifyTotpResult =
  | { valid: true; matchedStep: number }
  | { valid: false; reason: 'invalid_format' | 'invalid_code' | 'replayed_step' };

/**
 * Verifies an RFC 6238 TOTP code with:
 * - constant-time comparison
 * - +/- windowSteps drift tolerance (default +/- 1 step = +/- 30s)
 * - strict replay prevention (rejects any step <= lastUsedStep)
 */
export function verifyTotpCode(params: {
  secretBase32: string;
  code: string;
  nowMs?: number;
  windowSteps?: number;
  lastUsedStep?: number | null;
}): VerifyTotpResult {
  const normalized = params.code.trim();
  if (!/^\d{6}$/.test(normalized)) {
    return { valid: false, reason: 'invalid_format' };
  }

  const currentStep = getTotpStep(params.nowMs ?? Date.now());
  const windowSteps = params.windowSteps ?? 1;
  const lastUsedStep = params.lastUsedStep ?? null;

  let matchedStep: number | null = null;
  for (let delta = -windowSteps; delta <= windowSteps; delta += 1) {
    const step = currentStep + delta;
    if (step < 0) continue;
    const candidate = computeTotpCodeForStep(params.secretBase32, step);
    if (safeEqualHexOrString(candidate, normalized)) {
      matchedStep = step;
    }
  }

  if (matchedStep === null) {
    return { valid: false, reason: 'invalid_code' };
  }

  if (lastUsedStep !== null && matchedStep <= lastUsedStep) {
    return { valid: false, reason: 'replayed_step' };
  }

  return { valid: true, matchedStep };
}

function deriveAes256Key(masterSecret: string): Buffer {
  return createHash('sha256').update(`opspilot-totp-aes256gcm:${masterSecret}`, 'utf8').digest();
}

/** Encrypts a TOTP secret using AES-256-GCM before storing at rest in MongoDB. */
export function encryptTotpSecret(plaintextSecret: string, masterSecret: string): string {
  const key = deriveAes256Key(masterSecret);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintextSecret, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${ENVELOPE_PREFIX}:${iv.toString('hex')}:${authTag.toString('hex')}:${ciphertext.toString('hex')}`;
}

/** Decrypts an AES-256-GCM encrypted TOTP secret envelope. Throws on tamper or wrong key. */
export function decryptTotpSecret(envelope: string, masterSecret: string): string {
  const parts = envelope.split(':');
  if (parts.length !== 4 || parts[0] !== ENVELOPE_PREFIX) {
    throw new Error('Malformed encrypted TOTP secret envelope');
  }
  const [, ivHex, authTagHex, ciphertextHex] = parts as [string, string, string, string];
  const key = deriveAes256Key(masterSecret);
  const iv = Buffer.from(ivHex, 'hex');
  const authTag = Buffer.from(authTagHex, 'hex');
  const ciphertext = Buffer.from(ciphertextHex, 'hex');

  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return plaintext.toString('utf8');
}

/** Normalizes a recovery code so dashes/spaces/case don't break entry. */
export function normalizeRecoveryCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Computes the peppered SHA-256 hash of a recovery code for storage. */
export function hashRecoveryCode(pepper: string, code: string): string {
  return hashWithPepper(`${pepper}:recovery`, normalizeRecoveryCode(code));
}

/** Generates `count` single-use human-readable recovery codes (e.g. `ABCD-EFGH-JKLM`). */
export function generateRecoveryCodes(count = 10): string[] {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const codes: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const bytes = randomBytes(12);
    let raw = '';
    for (let j = 0; j < 12; j += 1) {
      raw += alphabet[bytes[j]! % alphabet.length]!;
    }
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`);
  }
  return codes;
}

/** Finds a matching recovery code hash index using constant-time comparisons. */
export function findMatchingRecoveryCodeIndex(
  pepper: string,
  candidateCode: string,
  storedHashes: ReadonlyArray<string>,
): number {
  const candidateHash = hashRecoveryCode(pepper, candidateCode);
  let matchIndex = -1;
  for (let i = 0; i < storedHashes.length; i += 1) {
    if (safeEqualHexOrString(candidateHash, storedHashes[i]!)) {
      matchIndex = i;
    }
  }
  return matchIndex;
}
