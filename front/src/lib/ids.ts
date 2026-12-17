const ID_CHARACTERS = 'abcdefghijklmnopqrstuvwxyz0123456789';

function randomString(length: number, characters: string): string {
  const bytes = new Uint8Array(length);
  const limit = 256 - (256 % characters.length);
  let result = '';

  // Reject values that would bias the distribution across the alphabet.
  while (result.length < length) {
    crypto.getRandomValues(bytes);
    for (const byte of bytes) {
      if (byte < limit) result += characters[byte % characters.length];
      if (result.length === length) break;
    }
  }

  return result;
}

export function generateId(): string {
  return randomString(16, ID_CHARACTERS);
}

export function generateAccessToken(): string {
  return randomString(32, ID_CHARACTERS + 'ABCDEFGHIJKLMNOPQRSTUVWXYZ');
}
