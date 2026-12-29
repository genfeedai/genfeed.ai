import type { ElevenLabsAccountVoicesService } from '@api/collections/voices/services/elevenlabs-account-voices.service';
import type { ExternalVoiceCatalogService } from '@api/collections/voices/services/external-voice-catalog.service';
import { VoiceChangeService } from '@api/collections/voices/services/voice-change.service';
import type { VoicesService } from '@api/collections/voices/services/voices.service';
import type { ElevenLabsService } from '@api/services/integrations/elevenlabs/services/elevenlabs.service';
import type { ElevenLabsConnectionService } from '@api/services/integrations/elevenlabs/services/elevenlabs-connection.service';
import type { HeyGenService } from '@api/services/integrations/heygen/services/heygen.service';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { downloadBounded } from '@libs/security/bounded-download';
import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@libs/security/bounded-download', () => ({
  downloadBounded: vi.fn(),
}));

const voice = (id: string, overrides = {}) => ({
  brandId: 'brand-1' as string | null,
  category: 'VOICE',
  cloneStatus: null as string | null,
  externalVoiceId: `external-${id}`,
  id,
  isCloned: false,
  isDeleted: false,
  isVoiceActive: true,
  organizationId: 'org-1',
  voiceProvider: 'ELEVENLABS',
  ...overrides,
});

function setup({
  heyGenError,
  isConnected = true,
}: {
  heyGenError?: Error;
  isConnected?: boolean;
} = {}) {
  const heyGenClone = {
    cloneStatus: 'READY',
    isCloned: true,
    voiceProvider: 'HEYGEN',
  };
  const rows = [
    voice('own'),
    voice('unbranded', { brandId: null }),
    voice('other-brand', { brandId: 'brand-2' }),
    voice('other-org', { organizationId: 'org-2' }),
    voice('heygen-clone', heyGenClone),
    voice('heygen-training', { ...heyGenClone, cloneStatus: 'PROCESSING' }),
    voice('heygen-off', { ...heyGenClone, isVoiceActive: false }),
    voice('heygen-stock', { voiceProvider: 'HEYGEN' }),
    voice('hedra', { voiceProvider: 'HEDRA' }),
  ];
  const stock = [
    {
      externalId: 'stock-external',
      externalProvider: 'ELEVENLABS',
      id: 'stock',
      isActive: true,
    },
    {
      externalId: 'off',
      externalProvider: 'ELEVENLABS',
      id: 'stock-off',
      isActive: false,
    },
  ];
  const connect = async () => {
    if (!isConnected) throw new BadRequestException('Connect your account');
    return { apiKey: 'own-key' };
  };
  const changeWithElevenLabs = vi.fn(async () => Buffer.from('changed'));
  const changeWithHeyGen = vi.fn(async () => 'https://heygen.test/changed.wav');
  const service = new VoiceChangeService(
    {
      prisma: asPrismaService({
        ingredient: {
          findFirst: async ({
            where,
          }: {
            where: {
              OR: Array<{ brandId: string | null }>;
              id: string;
              organizationId: string;
            };
          }) =>
            rows.find(
              (row) =>
                row.id === where.id &&
                row.organizationId === where.organizationId &&
                where.OR.some(({ brandId }) => brandId === row.brandId),
            ) ?? null,
        },
      }),
    } as unknown as VoicesService,
    {
      resolveSpeechVoice: async (_org: string, id: string) => ({
        externalVoiceId: `external-${id}`,
      }),
    } as unknown as ElevenLabsAccountVoicesService,
    {
      findOne: async (id: string) =>
        stock.find((entry) => entry.id === id) ?? null,
    } as unknown as ExternalVoiceCatalogService,
    { changeVoice: changeWithElevenLabs } as unknown as ElevenLabsService,
    {
      findPersonalConnection: async () =>
        isConnected ? { apiKey: 'own-key' } : undefined,
      resolve: connect,
    } as unknown as ElevenLabsConnectionService,
    {
      changeVoice: changeWithHeyGen,
      resolveOrganizationConnection: async () => {
        if (heyGenError) throw heyGenError;
        return connect();
      },
    } as unknown as HeyGenService,
  );
  return { changeWithElevenLabs, changeWithHeyGen, service };
}

describe('VoiceChangeService', () => {
  beforeEach(() => {
    vi.mocked(downloadBounded).mockResolvedValue({
      data: Buffer.from('speech'),
    } as Awaited<ReturnType<typeof downloadBounded>>);
  });

  it.each([
    ['own', 'external-own', 'ELEVENLABS'],
    ['unbranded', 'external-unbranded', 'ELEVENLABS'],
    ['stock', 'stock-external', 'ELEVENLABS'],
    ['heygen-clone', 'external-heygen-clone', 'HEYGEN'],
  ])('takes the %s voice', async (id, externalVoiceId, provider) => {
    const { service } = setup();

    const resolved = await service.resolve('org-1', 'brand-1', id);

    expect(resolved.externalVoiceId).toBe(externalVoiceId);
    expect(resolved.provider.toUpperCase()).toBe(provider);
  });

  it.each([
    'other-brand',
    'other-org',
    'heygen-training',
    'heygen-off',
    'heygen-stock',
    'hedra',
    'stock-off',
    'missing',
  ])('refuses the %s voice', async (id) => {
    const { service } = setup();

    await expect(service.resolve('org-1', 'brand-1', id)).rejects.toThrow(
      'Choose an ElevenLabs voice',
    );
  });

  it.each([true, false])(
    'reports the accounts when connected is %s',
    async (isConnected) => {
      const { service } = setup({ isConnected });

      await expect(service.readAccounts('org-1')).resolves.toEqual({
        hasElevenLabs: isConnected,
        hasHeyGen: isConnected,
      });
    },
  );

  it('does not mistake an outage for a missing account', async () => {
    const { service } = setup({ heyGenError: new Error('Settings are down') });

    await expect(service.readAccounts('org-1')).rejects.toThrow(
      'Settings are down',
    );
  });

  it.each(['own', 'heygen-clone'])(
    'asks for a connected account for the %s voice',
    async (id) => {
      const { service } = setup({ isConnected: false });

      await expect(service.resolve('org-1', 'brand-1', id)).rejects.toThrow(
        'Connect your account',
      );
    },
  );

  it('sends the speech to the supplier that owns the voice', async () => {
    const { changeWithElevenLabs, changeWithHeyGen, service } = setup();
    const speechUrl = 'https://cdn.test/speech.wav';
    const [elevenLabs, heyGen] = await Promise.all(
      ['own', 'heygen-clone'].map((id) =>
        service.resolve('org-1', 'brand-1', id),
      ),
    );

    await expect(
      service.change('org-1', elevenLabs, speechUrl),
    ).resolves.toMatchObject({ data: Buffer.from('changed') });
    await expect(
      service.change('org-1', heyGen, speechUrl),
    ).resolves.toMatchObject({ url: 'https://heygen.test/changed.wav' });

    expect(changeWithElevenLabs).toHaveBeenCalledWith(
      'external-own',
      expect.objectContaining({ data: Buffer.from('speech') }),
      'own-key',
    );
    expect(changeWithHeyGen).toHaveBeenCalledWith({
      apiKey: 'own-key',
      speechUrl,
      voiceId: 'external-heygen-clone',
    });
  });
});
