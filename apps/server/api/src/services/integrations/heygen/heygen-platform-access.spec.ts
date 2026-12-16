import { ExternalVoiceCatalogService } from '@api/collections/voices/services/external-voice-catalog.service';
import type { ApiKeyHelperService } from '@api/services/api-key/api-key-helper.service';
import type { ByokService } from '@api/services/byok/byok.service';
import type { ElevenLabsService } from '@api/services/integrations/elevenlabs/services/elevenlabs.service';
import { HEYGEN_NOT_CONNECTED_MESSAGE } from '@api/services/integrations/heygen/heygen-platform-access';
import { HeyGenService } from '@api/services/integrations/heygen/services/heygen.service';
import { VoiceProvider } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { HttpService } from '@nestjs/axios';
import { of } from 'rxjs';

/** The shipped state: every organization renders on its own HeyGen key. */
describe('HeyGen with the platform key switched off', () => {
  const http = { get: vi.fn(), post: vi.fn() };
  const byok = { lookupApiKeyWithIdentity: vi.fn() };
  const keys = { getApiKey: vi.fn() };
  let service: HeyGenService;

  const ownKey = { apiKey: 'own-key', credentialId: 'credential-a' };
  const sentKeys = () =>
    [...http.get.mock.calls, ...http.post.mock.calls].map(
      (call) => call.at(-1).headers['X-Api-Key'],
    );

  beforeEach(() => {
    vi.resetAllMocks();
    keys.getApiKey.mockReturnValue('platform-key');
    byok.lookupApiKeyWithIdentity.mockResolvedValue(undefined);
    http.get.mockReturnValue(
      of({
        data: { data: [], has_more: false, next_token: null },
        status: 200,
      }),
    );
    service = new HeyGenService(
      createMockLogger(),
      http as unknown as HttpService,
      keys as unknown as ApiKeyHelperService,
      byok as unknown as ByokService,
    );
  });

  it.each([undefined, 'platform'] as const)(
    'asks an organization without a key to connect one (kind: %s)',
    async (kind) => {
      await expect(
        service.resolveOrganizationConnection('org-a', kind),
      ).rejects.toThrow(HEYGEN_NOT_CONNECTED_MESSAGE);
    },
  );

  it('moves a saved platform reference onto the organization key', async () => {
    byok.lookupApiKeyWithIdentity.mockResolvedValue(ownKey);

    await expect(
      service.resolveOrganizationConnection('org-a', 'platform'),
    ).resolves.toEqual({
      apiKey: 'own-key',
      binding: {
        credentialVersionId: 'credential-a',
        kind: 'byok',
        organizationId: 'org-a',
        provider: 'heygen',
      },
    });
  });

  it('lists nothing and calls nobody without a key', async () => {
    await expect(service.getAvatars('org-a')).resolves.toEqual([]);
    await expect(service.getVoices('org-a')).resolves.toEqual([]);
    await expect(service.getPublicVoices('org-a')).resolves.toEqual([]);
    await expect(service.getAvatarPage('org-a')).resolves.toEqual({
      avatars: [],
      nextCursor: null,
      ownership: 'public',
    });
    expect(http.get).not.toHaveBeenCalled();
  });

  it('reads public and private catalogues on the organization key only', async () => {
    byok.lookupApiKeyWithIdentity.mockResolvedValue(ownKey);

    await service.getAvatars('org-a');
    await service.getVoices('org-a');
    await service.getPublicVoices('org-a');
    await service.getAvatarPage('org-a');

    expect(
      new Set(
        http.get.mock.calls.map(
          ([, { params }]) => params.ownership ?? params.type,
        ),
      ),
    ).toEqual(new Set(['public', 'private']));
    expect(new Set(sentKeys())).toEqual(new Set(['own-key']));
  });

  it('refuses a new render that names no organization key', async () => {
    await expect(
      service.submitModelVideo({ prompt: 'A city at night' }),
    ).rejects.toThrow(HEYGEN_NOT_CONNECTED_MESSAGE);
    expect(http.post).not.toHaveBeenCalled();
  });

  it('still polls a render the platform key already submitted', async () => {
    http.get.mockReturnValue(
      of({
        data: { data: { id: 'video-1', status: 'processing' } },
        status: 200,
      }),
    );

    await service.readVideoRequest('video-1');

    expect(sentKeys()).toEqual(['platform-key']);
  });

  it('leaves stored HeyGen voices alone in the global voice sync', async () => {
    const catalog = new ExternalVoiceCatalogService(
      asPrismaService({ externalVoice: {} }),
      createMockLogger(),
      {} as ElevenLabsService,
      service,
    );

    await expect(
      catalog.syncFromProviders([VoiceProvider.HEYGEN]),
    ).resolves.toEqual({ created: 0, total: 0, updated: 0 });
    expect(http.get).not.toHaveBeenCalled();
  });
});
