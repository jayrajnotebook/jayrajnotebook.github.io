export const PASSCODE_ALGORITHM = 'PBKDF2-SHA256' as const;
export const PASSCODE_ITERATIONS = 150000;
export const PASSCODE_MIN_LENGTH = 6;
export const PASSCODE_MAX_LENGTH = 128;
const SALT_BYTES = 16;
const HASH_BYTES = 32; // 256 bits

export interface DerivedPasscodeHash {
  algorithm: typeof PASSCODE_ALGORITHM;
  iterations: number;
  salt: string;
  hash: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function derivePbkdf2Bits(
  passcode: string,
  saltBytes: Uint8Array,
  iterations: number
): Promise<Uint8Array> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('Secure cryptography is unavailable in this browser.');
  }
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(passcode),
    {name: 'PBKDF2'},
    false,
    ['deriveBits']
  );

  // Copy into a dedicated ArrayBuffer to satisfy strict DOM BufferSource typings.
  const saltCopy = new ArrayBuffer(saltBytes.byteLength);
  new Uint8Array(saltCopy).set(saltBytes);

  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: saltCopy,
      iterations,
    },
    keyMaterial,
    HASH_BYTES * 8
  );
  return new Uint8Array(derived);
}

export function validatePasscodeFormat(passcode: string): string | null {
  if (passcode.length < PASSCODE_MIN_LENGTH) {
    return `Passcode must be at least ${PASSCODE_MIN_LENGTH} characters.`;
  }
  if (passcode.length > PASSCODE_MAX_LENGTH) {
    return `Passcode must be at most ${PASSCODE_MAX_LENGTH} characters.`;
  }
  const hasLetter = /[a-zA-Z]/.test(passcode);
  const hasDigit = /[0-9]/.test(passcode);
  if (!hasLetter || !hasDigit) {
    return 'Passcode must include both letters and numbers.';
  }
  return null;
}

export async function hashPasscode(passcode: string): Promise<DerivedPasscodeHash> {
  if (typeof crypto === 'undefined' || typeof crypto.getRandomValues !== 'function') {
    throw new Error('Secure random generator is unavailable in this browser.');
  }
  const saltBytes = new Uint8Array(SALT_BYTES);
  crypto.getRandomValues(saltBytes);
  const hashBytes = await derivePbkdf2Bits(passcode, saltBytes, PASSCODE_ITERATIONS);

  return {
    algorithm: PASSCODE_ALGORITHM,
    iterations: PASSCODE_ITERATIONS,
    salt: bytesToBase64(saltBytes),
    hash: bytesToBase64(hashBytes),
  };
}

export async function verifyPasscode(
  passcode: string,
  expected: {algorithm: string; iterations: number; salt: string; hash: string}
): Promise<boolean> {
  if (!passcode || expected.algorithm !== PASSCODE_ALGORITHM) return false;
  if (
    typeof expected.iterations !== 'number' ||
    expected.iterations < 100000 ||
    expected.iterations > 1000000
  ) {
    return false;
  }
  try {
    const saltBytes = base64ToBytes(expected.salt);
    const expectedHashBytes = base64ToBytes(expected.hash);
    const derived = await derivePbkdf2Bits(passcode, saltBytes, expected.iterations);
    return constantTimeEqual(derived, expectedHashBytes);
  } catch {
    return false;
  }
}
