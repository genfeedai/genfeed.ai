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

/** A stored value as the retired CryptoService wrote it: no auth tag. */
function retiredCbcEnvelope(value: string): string {
  const iv = randomBytes(16);
  const cipher = createCipheriv('aes-256-cbc', KEY, iv);
  const encrypted = Buffer.concat([
    cipher.update(value, 'utf8'),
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
  it('decrypts a multi-megabyte value without regex optimization', () => {
    const script = `
      import { decryptWithKey, deriveEncryptionKey, encryptWithKey } from ${JSON.stringify(
        new URL('./credential-cipher.ts', import.meta.url).href,
      )};
      const key = deriveEncryptionKey('test-secret');
      const value = 'x'.repeat(2_000_000);
      process.stdout.write(String(decryptWithKey(key, encryptWithKey(key, value)) === value));
    `;
    expect(
      execFileSync(
        process.execPath,
        ['--no-regexp-optimization', '--input-type=module', '--eval', script],
        { encoding: 'utf8' },
      ),
    ).toBe('true');
  });

  it.each([
    ['odd-length payload', `${'a'.repeat(32)}:abc:${'b'.repeat(32)}`],
    ['empty payload', `${'a'.repeat(32)}::${'b'.repeat(32)}`],
    ['non-hex payload', `${'a'.repeat(32)}:zz:${'b'.repeat(32)}`],
    ['short IV', `${'a'.repeat(30)}:ab:${'b'.repeat(32)}`],
    ['short auth tag', `${'a'.repeat(32)}:ab:${'b'.repeat(30)}`],
    ['extra segment', `${'a'.repeat(32)}:ab:${'b'.repeat(32)}:ab`],
    ['trailing newline', `${'a'.repeat(32)}:ab:${'b'.repeat(32)}\n`],
    ['no envelope (plain text)', 'plain-oauth-token'],
    ['the retired AES-256-CBC envelope', retiredCbcEnvelope('old-bot-token')],
  ])('refuses a value with %s, without repeating it', (_name, value) => {
    expect(isEncryptedValue(value)).toBe(false);

    let message = '';
    try {
      decryptWithKey(KEY, value);
    } catch (error: unknown) {
      message = error instanceof Error ? error.message : '';
    }
    expect(message).toContain('not in the supported encrypted format');
    expect(message).not.toContain(value);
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
});
