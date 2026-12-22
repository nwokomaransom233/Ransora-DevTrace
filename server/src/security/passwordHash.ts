import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

interface ScryptOptions {
  N: number;
  r: number;
  p: number;
  maxmem: number;
}

const scryptAsync = promisify<string, string, number, ScryptOptions, Buffer>(
  scryptCallback,
);

const SCRYPT_ALGORITHM = 'scrypt';
const SCRYPT_N = 16_384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEY_LENGTH = 64;
const SCRYPT_SALT_BYTES = 16;
// 128 * N * r * 2 headroom = 32 MiB; budget 64 MiB so OpenSSL scrypt never rejects defaults.
const SCRYPT_MAX_MEM_BYTES = 64 * 1024 * 1024;
const HEX_PATTERN = /^[0-9a-f]+$/;

/**
 * Hashes a password using Node.js built-in `crypto.scrypt` with a CSPRNG per-user
 * 16-byte salt and self-describing parameter encoding (`scrypt$N$r$p$salt$hash`).
 */
export async function hashPassword(plainPassword: string): Promise<string> {
  if (typeof plainPassword !== 'string' || plainPassword.trim().length === 0) {
    throw new Error('Password must be a non-empty string for hashing.');
  }

  const saltHex = randomBytes(SCRYPT_SALT_BYTES).toString('hex');
  const derivedKey = await scryptAsync(plainPassword, saltHex, SCRYPT_KEY_LENGTH, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: SCRYPT_MAX_MEM_BYTES,
  });

  return [
    SCRYPT_ALGORITHM,
    String(SCRYPT_N),
    String(SCRYPT_R),
    String(SCRYPT_P),
    saltHex,
    derivedKey.toString('hex'),
  ].join('$');
}

/**
 * Verifies a plaintext password against a serialized `crypto.scrypt` hash using
 * constant-time `crypto.timingSafeEqual`.
 */
export async function verifyPassword(
  plainPassword: string,
  storedHash: string,
): Promise<boolean> {
  if (typeof plainPassword !== 'string' || typeof storedHash !== 'string') {
    return false;
  }

  const parts = storedHash.split('$');
  if (parts.length !== 6) {
    return false;
  }

  const [algorithm, nStr, rStr, pStr, saltHex, expectedHex] = parts;
  if (algorithm !== SCRYPT_ALGORITHM || !saltHex || !expectedHex) {
    return false;
  }

  if (!HEX_PATTERN.test(saltHex) || !HEX_PATTERN.test(expectedHex)) {
    return false;
  }

  const n = Number(nStr);
  const r = Number(rStr);
  const p = Number(pStr);
  if (
    !Number.isInteger(n) ||
    !Number.isInteger(r) ||
    !Number.isInteger(p) ||
    n < 1024 ||
    r < 1 ||
    p < 1
  ) {
    return false;
  }

  const expectedBuffer = Buffer.from(expectedHex, 'hex');
  if (expectedBuffer.length === 0) {
    return false;
  }

  const maxmem = Math.max(SCRYPT_MAX_MEM_BYTES, 256 * n * r);
  const derivedKey = await scryptAsync(plainPassword, saltHex, expectedBuffer.length, {
    N: n,
    r,
    p,
    maxmem,
  });

  if (derivedKey.length !== expectedBuffer.length) {
    return false;
  }

  return timingSafeEqual(derivedKey, expectedBuffer);
}
