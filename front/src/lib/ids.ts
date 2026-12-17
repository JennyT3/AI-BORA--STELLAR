/**
 * Cryptographically secure random identifiers.
 *
 * Math.random() is predictable and must not be used for access tokens or for
 * document IDs that are also used as on-chain payment IDs.
 */

const LOWER_ALNUM = 'abcdefghijklmnopqrstuvwxyz0123456789';
const ALNUM = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

/** Random string of `length` characters from `alphabet` (no modulo bias). */
export function secureRandomString(length: number, alphabet: string = LOWER_ALNUM): string {
  const max = 256 - (256 % alphabet.length); // reject bytes that would bias the result
  let out = '';
  while (out.length < length) {
    const bytes = crypto.getRandomValues(new Uint8Array(length * 2));
    for (const b of bytes) {
      if (b < max) out += alphabet[b % alphabet.length];
      if (out.length === length) break;
    }
  }
  return out;
}

/** Short lowercase document ID (e.g. "k3x9…"), 12 chars by default. */
export function secureId(length = 12): string {
  return secureRandomString(length, LOWER_ALNUM);
}

/** Mixed-case access token, 32 chars by default (~190 bits). */
export function secureToken(length = 32): string {
  return secureRandomString(length, ALNUM);
}
