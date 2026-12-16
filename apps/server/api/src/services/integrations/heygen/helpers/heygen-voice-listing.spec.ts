import { describe, expect, it, vi } from 'vitest';

import {
  type HeyGenVoiceListing,
  listPersonalHeyGenVoices,
  listPublicHeyGenVoices,
} from './heygen-voice-listing';

const platformConnection = {
  apiKey: 'platform-key',
  binding: {
    provider: 'heygen' as const,
    kind: 'platform' as const,
    organizationId: 'org-1',
    credentialVersionId: 'version-1',
  },
};

const ownConnection = {
  apiKey: 'byok-key',
  binding: {
    provider: 'heygen' as const,
    kind: 'byok' as const,
    organizationId: 'org-1',
    credentialVersionId: 'cred-1',
  },
};

const publicVoice = {
  connection: {
    kind: 'platform' as const,
    organizationId: 'org-1',
    provider: 'heygen' as const,
  },
  gender: 'female' as const,
  index: 0,
  name: 'Stock',
  ownership: 'public' as const,
  preview: '',
  voiceId: 'stock',
};

function listing(
  overrides: Partial<HeyGenVoiceListing> = {},
): HeyGenVoiceListing {
  return {
    constructorName: 'HeyGenService',
    lookupPersonalConnection: vi.fn().mockResolvedValue(undefined),
    lookupPublicConnection: vi.fn().mockResolvedValue(platformConnection),
    readVoiceCatalog: vi.fn().mockResolvedValue([publicVoice]),
    warn: vi.fn(),
    ...overrides,
  };
}

describe('listPublicHeyGenVoices', () => {
  it('returns nothing and skips HeyGen when no connection serves them', async () => {
    const reader = listing({
      lookupPublicConnection: vi.fn().mockResolvedValue(undefined),
    });

    await expect(listPublicHeyGenVoices(reader, 'org-1')).resolves.toEqual([]);
    expect(reader.readVoiceCatalog).not.toHaveBeenCalled();
  });

  it('reads the public partition on the connection that serves it', async () => {
    const reader = listing();

    await expect(listPublicHeyGenVoices(reader, 'org-1')).resolves.toEqual([
      publicVoice,
    ]);
    expect(reader.readVoiceCatalog).toHaveBeenCalledWith(
      platformConnection,
      'public',
    );
  });
});

describe('listPersonalHeyGenVoices', () => {
  it('returns nothing without an entitled workspace key', async () => {
    const reader = listing();

    await expect(listPersonalHeyGenVoices(reader, 'org-1')).resolves.toEqual(
      [],
    );
    expect(reader.readVoiceCatalog).not.toHaveBeenCalled();
  });

  it('lets a credential lookup failure surface', async () => {
    const reader = listing({
      lookupPersonalConnection: vi
        .fn()
        .mockRejectedValue(new Error('storage down')),
    });

    await expect(listPersonalHeyGenVoices(reader, 'org-1')).rejects.toThrow(
      'storage down',
    );
    expect(reader.warn).not.toHaveBeenCalled();
  });

  it('reads the private partition with the workspace credential', async () => {
    const reader = listing({
      lookupPersonalConnection: vi.fn().mockResolvedValue(ownConnection),
    });

    await expect(listPersonalHeyGenVoices(reader, 'org-1')).resolves.toEqual([
      publicVoice,
    ]);
    expect(reader.readVoiceCatalog).toHaveBeenCalledWith(
      ownConnection,
      'private',
    );
  });

  it('keeps stock voices when the workspace listing fails', async () => {
    const reader = listing({
      lookupPersonalConnection: vi.fn().mockResolvedValue(ownConnection),
      readVoiceCatalog: vi.fn().mockRejectedValue(new Error('heygen down')),
    });

    await expect(listPersonalHeyGenVoices(reader, 'org-1')).resolves.toEqual(
      [],
    );
    expect(reader.warn).toHaveBeenCalledWith(
      'HeyGenService personal voices unavailable',
      { error: 'heygen down' },
    );
  });
});
