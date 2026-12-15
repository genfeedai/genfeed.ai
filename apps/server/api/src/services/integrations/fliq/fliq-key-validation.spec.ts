import { describe, expect, it } from 'vitest';
import {
  hasFliqCredentialBinding,
  validateFliqKey,
} from './fliq-key-validation';

describe('Fliq credential binding', () => {
  it('accepts platform jobs and matching organization credentials', () => {
    expect(hasFliqCredentialBinding({})).toBe(true);
    expect(
      hasFliqCredentialBinding({ byokProvider: 'fliq', apiKeyOverride: 'org' }),
    ).toBe(true);
  });

  it.each([
    { byokProvider: 'fliq' },
    { byokProvider: 'fliq', apiKeyOverride: '' },
    { byokProvider: 'fal', apiKeyOverride: 'org' },
    { apiKeyOverride: 'org' },
  ])('rejects missing and mismatched credentials', (request) => {
    expect(hasFliqCredentialBinding(request)).toBe(false);
  });

  it('rejects malformed keys before making a request', async () => {
    expect((await validateFliqKey('invalid\nheader')).isValid).toBe(false);
  });
});
