import { execFileSync } from 'node:child_process';
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import {
  decryptWithKey,
  deriveEncryptionKey,
  encryptWithKey,
  isEncryptedValue,
} from './credential-cipher';

const SECRET = 'test-secret';
const KEY = deriveEncryptionKey(SECRET);

/** Produce a legacy AES-256-CBC envelope exactly as the retired CryptoService did. */
function legacyCbcEncrypt(key: Buffer, value: string): string {
  const iv = randomBytes(16);
  const cipher = createCipheriv('aes-256-cbc', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(value, 'utf8'),
    cipher.final(),
  ]);
  return `${iv.toString('hex')}:${encrypted.toString('hex')}`;
}

/** Produce a legacy envelope that deterministically fails PKCS#7 validation. */
function legacyCbcWithInvalidPadding(key: Buffer): string {
  const iv = randomBytes(16);
  const cipher = createCipheriv('aes-256-cbc', key, iv);
  cipher.setAutoPadding(false);
  const encrypted = Buffer.concat([
    cipher.update(Buffer.alloc(16)),
    cipher.final(),
  ]);
  return `${iv.toString('hex')}:${encrypted.toString('hex')}`;
}

describe('credential-cipher', () => {
  it('derives the historical sha256 key', () => {
    expect(KEY).toEqual(createHash('sha256').update(SECRET).digest());
    expect(KEY).toHaveLength(32);
  });

  it('round-trips through the GCM envelope', () => {
    const ciphertext = encryptWithKey(KEY, 'super-secret-token');
    expect(isEncryptedValue(ciphertext)).toBe(true);
    expect(decryptWithKey(KEY, ciphertext)).toBe('super-secret-token');
  });

  // V8 compiles a pattern unoptimized once a process holds a lot of compiled
  // patterns; a repeated group over the value then overflows the stack. A new
  // process with the flag makes that state certain.
  it.each([
    ['GCM', 'aes-256-gcm'],
    ['legacy CBC', 'aes-256-cbc'],
  ])(
    'decrypts a multi-megabyte %s value without regex optimization',
    (_name, algorithm) => {
      const script = `
      import { createCipheriv } from 'node:crypto';
      import { decryptWithKey, deriveEncryptionKey, encryptWithKey } from ${JSON.stringify(
        new URL('./credential-cipher.ts', import.meta.url).href,
      )};
      const key = deriveEncryptionKey('test-secret');
      const value = 'x'.repeat(2_000_000);
      const iv = Buffer.alloc(16, 1);
      const cipher = createCipheriv('aes-256-cbc', key, iv);
      const stored = ${JSON.stringify(algorithm)} === 'aes-256-gcm'
        ? encryptWithKey(key, value)
        : iv.toString('hex') + ':' + Buffer.concat([cipher.update(value), cipher.final()]).toString('hex');
      process.stdout.write(String(decryptWithKey(key, stored) === value));
    `;
      expect(
        execFileSync(
          process.execPath,
          ['--no-regexp-optimization', '--input-type=module', '--eval', script],
          { encoding: 'utf8' },
        ),
      ).toBe('true');
    },
  );

  it.each([
    ['odd-length payload', `${'a'.repeat(32)}:abc:${'b'.repeat(32)}`],
    ['empty payload', `${'a'.repeat(32)}::${'b'.repeat(32)}`],
    ['non-hex payload', `${'a'.repeat(32)}:zz:${'b'.repeat(32)}`],
    ['short IV', `${'a'.repeat(30)}:ab:${'b'.repeat(32)}`],
    ['short auth tag', `${'a'.repeat(32)}:ab:${'b'.repeat(30)}`],
    ['extra segment', `${'a'.repeat(32)}:ab:${'b'.repeat(32)}:ab`],
    ['trailing newline', `${'a'.repeat(32)}:ab:${'b'.repeat(32)}\n`],
  ])('treats a value with %s as plaintext', (_name, value) => {
    expect(isEncryptedValue(value)).toBe(false);
    expect(decryptWithKey(KEY, value)).toBe(value);
  });

  it('accepts an upper-case envelope', () => {
    const ciphertext = encryptWithKey(KEY, 'super-secret-token').toUpperCase();
    expect(isEncryptedValue(ciphertext)).toBe(true);
    expect(decryptWithKey(KEY, ciphertext)).toBe('super-secret-token');
  });

  it('passes empty values through unchanged', () => {
    expect(encryptWithKey(KEY, '')).toBe('');
    expect(decryptWithKey(KEY, '')).toBe('');
  });

  it('treats non-envelope values as legacy plaintext', () => {
    expect(decryptWithKey(KEY, 'plain-oauth-token')).toBe('plain-oauth-token');
    expect(isEncryptedValue('plain-oauth-token')).toBe(false);
  });

  it('throws on GCM auth failure (wrong key)', () => {
    const ciphertext = encryptWithKey(KEY, 'secret');
    const wrongKey = deriveEncryptionKey('other-secret');
    expect(() => decryptWithKey(wrongKey, ciphertext)).toThrow();
  });

  it('throws on tampered GCM ciphertext', () => {
    const ciphertext = encryptWithKey(KEY, 'secret');
    const [iv, payload, tag] = ciphertext.split(':');
    const flipped = payload.startsWith('a')
      ? `b${payload.slice(1)}`
      : `a${payload.slice(1)}`;
    expect(() => decryptWithKey(KEY, `${iv}:${flipped}:${tag}`)).toThrow();
  });

  it('decrypts legacy CBC envelopes written by the retired CryptoService', () => {
    const legacy = legacyCbcEncrypt(KEY, 'legacy-bot-token');
    expect(isEncryptedValue(legacy)).toBe(false);
    expect(decryptWithKey(KEY, legacy)).toBe('legacy-bot-token');
  });

  it('returns legacy CBC values as-is when decryption fails', () => {
    const legacy = legacyCbcWithInvalidPadding(KEY);
    expect(decryptWithKey(KEY, legacy)).toBe(legacy);
  });
});
