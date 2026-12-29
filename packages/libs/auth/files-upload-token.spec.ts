import { describe, expect, it } from 'vitest';
import {
  FILES_UPLOAD_TOKEN_TTL_SECONDS,
  signFilesUploadToken,
  verifyFilesUploadToken,
} from './files-upload-token';

const KEY = 'files-service-key';
const NOW = 1_000_000;
const EXPIRY = NOW + FILES_UPLOAD_TOKEN_TTL_SECONDS * 1000;
const GRANT = {
  contentType: 'video/webm;codecs=vp9',
  key: 'ingredient-1',
  maxBytes: 10,
  type: 'videos',
};

describe('files upload token', () => {
  it('carries the grant with the bare content type until it expires', () => {
    const token = signFilesUploadToken(GRANT, KEY, NOW);

    expect(verifyFilesUploadToken(token, KEY, EXPIRY - 1)).toEqual({
      ...GRANT,
      contentType: 'video/webm',
    });
    expect(verifyFilesUploadToken(token, KEY, EXPIRY)).toBeNull();
  });

  it('rejects another key, a swapped payload and a malformed token', () => {
    const token = signFilesUploadToken(GRANT, KEY, NOW);
    const other = signFilesUploadToken({ ...GRANT, maxBytes: 99 }, KEY, NOW);
    const [payload] = other.split('.');
    const [, signature] = token.split('.');

    for (const forged of [
      `${payload}.${signature}`,
      `${token}.extra`,
      payload ?? '',
      '',
    ]) {
      expect(verifyFilesUploadToken(forged, KEY, NOW)).toBeNull();
    }
    expect(verifyFilesUploadToken(token, 'another-key', NOW)).toBeNull();
    expect(verifyFilesUploadToken(token, '', NOW)).toBeNull();
  });

  it.each([
    ['../escape', 'videos'],
    ['/absolute', 'videos'],
    ['a/../../b', 'videos'],
    ['ingredient-1', '../videos'],
    ['ingredient-1', 'videos/nested'],
  ])('refuses to sign key %s of type %s', (key, type) => {
    expect(() =>
      signFilesUploadToken({ ...GRANT, key, type }, KEY, NOW),
    ).toThrow();
  });
});
