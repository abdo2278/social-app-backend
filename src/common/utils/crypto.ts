import { createHash, randomInt, timingSafeEqual } from 'node:crypto';

/** SHA-256 hex digest. Used for values that must be stored but never echoed back. */
export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/**
 * Cryptographically random numeric one-time code ("0" padded, so leading zeros
 * are preserved). `randomInt` is uniform, unlike `Math.random()`.
 */
export function generateNumericCode(length = 6): string {
  let code = '';
  for (let index = 0; index < length; index += 1) {
    code += randomInt(0, 10).toString();
  }
  return code;
}

/** Constant-time comparison of two hex digests. */
export function safeEqualHex(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left, 'hex');
  const rightBuffer = Buffer.from(right, 'hex');
  if (leftBuffer.length === 0 || leftBuffer.length !== rightBuffer.length) return false;
  return timingSafeEqual(leftBuffer, rightBuffer);
}
