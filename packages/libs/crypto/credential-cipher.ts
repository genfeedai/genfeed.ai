import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';

const GCM_ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 16;
const IV_HEX_LENGTH = IV_BYTES * 2;
const AUTH_TAG_HEX_LENGTH = 32; // 16-byte GCM tag

const NON_HEX_PATTERN = /[^0-9a-f]/i;

/**
 * True when `value` is whole hex-encoded bytes. Searching for one wrong
 * character keeps the stack flat: a repeated group over a multi-megabyte value
 * can overflow it.
 */
function isHexBytes(value: string): boolean {
  return (
    value.length > 0 && value.length % 2 === 0 && !NON_HEX_PATTERN.test(value)
  );
}

/**
 * The parts of the canonical on-disk ciphertext envelope,
 * `ivHex:ciphertextHex:authTagHex` with a 16-byte IV, even-length ciphertext
 * and a 16-byte GCM auth tag, or `null` for any other value. The strict
 * lengths make a plaintext token a near-impossible false positive, so a match
 * can safely be treated as "already encrypted".
 */
function parseGcmEnvelope(
  value: string,
): [ivHex: string, encryptedHex: string, authTagHex: string] | null {
  const [ivHex, encryptedHex, authTagHex, ...rest] = value.split(':', 4);
  return rest.length === 0 &&
    ivHex?.length === IV_HEX_LENGTH &&
    authTagHex?.length === AUTH_TAG_HEX_LENGTH &&
    encryptedHex !== undefined &&
    [ivHex, encryptedHex, authTagHex].every(isHexBytes)
    ? [ivHex, encryptedHex, authTagHex]
    : null;
}

/** Derive the 32-byte AES key from the shared secret (sha256, historical). */
export function deriveEncryptionKey(secret: string): Buffer {
  return createHash('sha256').update(secret).digest();
}

/**
 * Config-layer accessor for the shared encryption secret (same boundary as
 * `@libs/config`'s lightweight config services). Throws when unset so
 * encryption can never silently fall back to persisting plaintext —
 * mirroring `ConfigService.tokenEncryptionKey`, which DI consumers should
 * prefer.
 */
export function resolveTokenEncryptionKey(): string {
  const key = process.env.TOKEN_ENCRYPTION_KEY;
  if (!key) {
    throw new Error(
      'TOKEN_ENCRYPTION_KEY is required to encrypt credential secrets but is not set',
    );
  }
  return key;
}

/** True when `value` is in the canonical GCM ciphertext envelope. */
export function isEncryptedValue(value: string): boolean {
  return parseGcmEnvelope(value) !== null;
}

/**
 * Encrypt a plaintext secret into the canonical GCM envelope.
 * Empty values pass through unchanged.
 */
export function encryptWithKey(key: Buffer, value: string): string {
  if (!value) {
    return value;
  }

  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(GCM_ALGORITHM, key, iv);
  const encrypted = Buffer.concat([
    cipher.update(value, 'utf8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return `${iv.toString('hex')}:${encrypted.toString('hex')}:${authTag.toString('hex')}`;
}

/**
 * Decrypt a stored secret. Empty values pass through unchanged.
 *
 * Throws for a value outside the canonical GCM envelope, and for a wrong key or
 * tampered ciphertext, so callers are never handed back what is stored. The
 * error never carries the value.
 */
export function decryptWithKey(key: Buffer, value: string): string {
  if (!value) {
    return value;
  }

  const envelope = parseGcmEnvelope(value);
  if (!envelope) {
    throw new Error(
      'Stored secret is not in the supported encrypted format; reconnect the account or save the key again',
    );
  }

  const [ivHex, encryptedHex, authTagHex] = envelope;
  const decipher = createDecipheriv(
    GCM_ALGORITHM,
    key,
    Buffer.from(ivHex, 'hex'),
  );
  decipher.setAuthTag(Buffer.from(authTagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(encryptedHex, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}
