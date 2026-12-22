import { CredentialPlatform } from '@genfeedai/contracts';
import {
  DEFAULT_CHAR_LIMIT,
  isCharacterCountOnly,
  resolvePlatformCharLimit,
  resolvePlatformLabel,
} from '@ui-constants/platform-char-limit.constant';
import { describe, expect, it } from 'vitest';

describe('resolvePlatformCharLimit', () => {
  it('reads the longest caption from the channel capability catalog', () => {
    expect(resolvePlatformCharLimit(CredentialPlatform.TWITTER)).toBe(25_000);
    expect(resolvePlatformCharLimit(CredentialPlatform.LINKEDIN)).toBe(3000);
    expect(resolvePlatformCharLimit(CredentialPlatform.FACEBOOK)).toBe(63_206);
    expect(resolvePlatformCharLimit(CredentialPlatform.THREADS)).toBe(500);
  });

  it('falls back when no channel is selected or catalogued', () => {
    expect(resolvePlatformCharLimit(undefined)).toBe(DEFAULT_CHAR_LIMIT);
    expect(resolvePlatformCharLimit('not-a-channel')).toBe(DEFAULT_CHAR_LIMIT);
  });
});

describe('isCharacterCountOnly', () => {
  it('counts an X post past 280 without naming a limit', () => {
    expect(isCharacterCountOnly(CredentialPlatform.TWITTER, 281)).toBe(true);
  });

  it('names the X ceiling once it is passed', () => {
    expect(isCharacterCountOnly(CredentialPlatform.TWITTER, 25_001)).toBe(
      false,
    );
  });

  it('keeps the limit on every other channel', () => {
    expect(isCharacterCountOnly(CredentialPlatform.THREADS, 281)).toBe(false);
  });
});

describe('resolvePlatformLabel', () => {
  it('uses the catalogued channel name', () => {
    expect(resolvePlatformLabel(CredentialPlatform.TWITTER)).toBe(
      'X (Twitter)',
    );
  });

  it('falls back to the raw platform for an unknown channel', () => {
    expect(resolvePlatformLabel('carrier-pigeon')).toBe('carrier-pigeon');
    expect(resolvePlatformLabel(undefined)).toBe('');
  });
});
