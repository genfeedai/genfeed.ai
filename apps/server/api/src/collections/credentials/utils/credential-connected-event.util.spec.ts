import { CREDENTIAL_CONNECTED_EVENT } from '@api/collections/credentials/constants/credential-events.constants';
import type { CredentialDocument } from '@api/collections/credentials/credential.types';
import { emitCredentialConnectionSettled } from '@api/collections/credentials/utils/credential-profile-event.util';
import { describe, expect, it, vi } from 'vitest';

function credential(overrides: Record<string, unknown> = {}) {
  return {
    brandId: 'brand-1',
    id: 'cred-1',
    organizationId: 'org-1',
    platform: 'INSTAGRAM',
    userId: 'user-1',
    ...overrides,
  } as unknown as CredentialDocument;
}

describe('emitCredentialConnected', () => {
  it('announces a connected account even when the provider reported no profile media', () => {
    const emit = vi.fn();

    emitCredentialConnectionSettled({ emit } as never, credential(), {});

    expect(emit).toHaveBeenCalledWith(CREDENTIAL_CONNECTED_EVENT, {
      brandId: 'brand-1',
      credentialId: 'cred-1',
      organizationId: 'org-1',
      platform: 'instagram',
      userId: 'user-1',
    });
  });

  it.each([
    ['brand', { brandId: null }],
    ['organization', { organizationId: null }],
    ['owner', { userId: null }],
  ])('says nothing for a credential without a %s', (_name, overrides) => {
    const emit = vi.fn();

    emitCredentialConnectionSettled(
      { emit } as never,
      credential(overrides),
      {},
    );

    expect(emit).not.toHaveBeenCalled();
  });
});
