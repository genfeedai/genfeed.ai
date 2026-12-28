import { AdMultiplierSoundService } from '@api/collections/content-runs/services/ad-multiplier-sound.service';
import type { VoiceChangeService } from '@api/collections/voices/services/voice-change.service';
import type { ByokService } from '@api/services/byok/byok.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import type { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { asConfigService } from '@libs/config/config.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it, vi } from 'vitest';

type Where = {
  brandId?: string;
  category?: { in: string[] };
  id: string;
  organizationId?: string;
};

function setup({ isDeliveryOn = false } = {}) {
  const stored: Array<{ name: string; source: unknown }> = [];
  const changed: unknown[] = [];
  const row = (id: string, extra = {}) => ({
    brandId: 'brand-1',
    category: 'VIDEO',
    id,
    metadataId: `metadata-${id}`,
    organizationId: 'org-1',
    s3Key: `ingredients/videos/${id}`,
    ...extra,
  });
  const rows = [
    row('edit'),
    row('original', {
      category: 'AVATAR',
      s3Key: 'ingredients/avatars/original',
    }),
    row('photo', { category: 'IMAGE' }),
    row('other-brand', { brandId: 'brand-2' }),
    row('other-org', { organizationId: 'org-2' }),
  ];
  const metadata = new Map<string, { hasAudio?: boolean }>();
  const isMatch = (where: Where) => (candidate: (typeof rows)[number]) =>
    candidate.id === where.id &&
    candidate.brandId === where.brandId &&
    candidate.organizationId === where.organizationId;
  const audioOverlay = vi.fn(async ({ outputKey }: { outputKey: string }) => ({
    s3Key: `ingredients/videos/${outputKey}`,
  }));
  const service = new AdMultiplierSoundService(
    asPrismaService({
      ingredient: {
        findFirst: async ({ where }: { where: Where }) =>
          rows.find(
            (candidate) =>
              isMatch(where)(candidate) &&
              where.category?.in.includes(candidate.category),
          ) ?? null,
        updateMany: async ({
          data,
          where,
        }: {
          data: { s3Key: string };
          where: Where;
        }) => {
          for (const match of rows.filter(isMatch(where)))
            match.s3Key = data.s3Key;
        },
      },
      metadata: {
        updateMany: async ({
          data,
          where,
        }: {
          data: { hasAudio: boolean };
          where: { id: string };
        }) => {
          metadata.set(where.id, data);
        },
      },
    }),
    {
      audioOverlay,
      uploadToS3: async (name: string, type: string, source: unknown) => {
        stored.push({ name, source });
        return { s3Key: `ingredients/${type}/${name}` };
      },
      extractMetadataFromUrl: async (url: string) => ({
        hasAudio: url.includes('original'),
      }),
      getPresignedDownloadUrlForObjectKey: async (key: string) =>
        `https://storage.test/${key}`,
    } as unknown as FilesClientService,
    {
      issueServerPublish: async (organizationId: string, ids: string[]) =>
        new Map(
          ids.map((id) => {
            if (
              !rows.some(
                (row) => row.id === id && row.organizationId === organizationId,
              )
            )
              throw new Error('Publication media is unavailable');
            return [id, `https://grant.test/${id}`];
          }),
        ),
    } as unknown as AuthorizedMediaUrlService,
    asConfigService({ isAuthorizedMediaDeliveryEnabled: isDeliveryOn }),
    {
      separateDialogue: async (url: string) => ({
        backgroundUrl: `${url}/background.wav`,
        dialogueUrl: `${url}/speech.wav`,
      }),
    } as unknown as ReplicateService,
    { resolveApiKey: async () => undefined } as unknown as ByokService,
    {
      change: async (...input: unknown[]) => {
        changed.push(input);
        return { type: 'url', url: 'https://voice.test/changed.wav' };
      },
      resolve: async (org: string, brand: string, voiceId: string) => {
        if (`${org}/${brand}` !== 'org-1/brand-1')
          throw new Error('Voice refused');
        return { externalVoiceId: `external-${voiceId}` };
      },
    } as unknown as VoiceChangeService,
  );
  return { audioOverlay, changed, metadata, rows, service, stored };
}

describe('AdMultiplierSoundService', () => {
  it('puts the original sound on the edit and keeps the same Library asset', async () => {
    const { audioOverlay, metadata, rows, service } = setup();

    await service.restore('org-1', 'brand-1', 'original', 'edit');

    expect(audioOverlay).toHaveBeenCalledWith({
      audioUrl: 'https://storage.test/ingredients/avatars/original',
      mixMode: 'replace',
      outputKey: 'edit',
      videoUrl: 'https://storage.test/ingredients/videos/edit',
    });
    expect(rows.find(({ id }) => id === 'edit')?.s3Key).toBe(
      'ingredients/videos/edit',
    );
    expect(metadata.get('metadata-edit')).toEqual({ hasAudio: true });
  });

  it('reads from the file whether a video has sound', async () => {
    const { service } = setup();

    await expect(
      service.hasSound('org-1', 'brand-1', 'original'),
    ).resolves.toBe(true);
    await expect(service.hasSound('org-1', 'brand-1', 'edit')).resolves.toBe(
      false,
    );
  });

  it.each(['photo', 'other-brand', 'other-org', 'missing'])(
    'refuses %s on either side without touching a file',
    async (id) => {
      const { audioOverlay, service } = setup();

      await expect(
        service.restore('org-1', 'brand-1', id, 'edit'),
      ).rejects.toThrow('not found');
      await expect(
        service.restore('org-1', 'brand-1', 'original', id),
      ).rejects.toThrow('not found');
      expect(audioOverlay).not.toHaveBeenCalled();
    },
  );

  it('changes only the speech of the original and stores both parts', async () => {
    const { changed, service, stored } = setup();

    const sound = await service.makeVoiced('org-1', 'brand-1', {
      sourceVideoId: 'original',
      versionId: 'version-1',
      voiceId: 'maya-voice',
    });

    const original = 'https://storage.test/ingredients/avatars/original';
    expect(changed).toEqual([
      [
        'org-1',
        { externalVoiceId: 'external-maya-voice' },
        `${original}/speech.wav`,
      ],
    ]);
    expect(stored.map(({ source }) => source)).toEqual([
      { type: 'url', url: `${original}/background.wav` },
      { type: 'url', url: 'https://voice.test/changed.wav' },
    ]);
    expect(sound).toEqual({
      backgroundKey: 'ingredients/musics/version-1-background',
      speechKey: 'ingredients/musics/version-1-speech',
    });
  });

  it.each([
    ['another organization', 'org-2', 'brand-1'],
    ['another brand', 'org-1', 'brand-2'],
  ])('makes no voice for %s', async (_name, organizationId, brandId) => {
    const { changed, service, stored } = setup();

    await expect(
      service.makeVoiced(organizationId, brandId, {
        sourceVideoId: 'original',
        versionId: 'version-1',
        voiceId: 'maya-voice',
      }),
    ).rejects.toThrow();
    expect(changed).toEqual([]);
    expect(stored).toEqual([]);
  });

  it('puts the new speech on the edit, then the background under it', async () => {
    const { audioOverlay, metadata, service } = setup();

    await service.applyVoiced('org-1', 'brand-1', 'edit', {
      backgroundKey: 'ingredients/musics/background',
      speechKey: 'ingredients/musics/speech',
    });

    expect(audioOverlay.mock.calls.map(([call]) => call)).toEqual([
      expect.objectContaining({
        audioUrl: 'https://storage.test/ingredients/musics/speech',
        mixMode: 'replace',
        videoUrl: 'https://storage.test/ingredients/videos/edit',
      }),
      expect.objectContaining({
        audioUrl: 'https://storage.test/ingredients/musics/background',
        mixMode: 'mix',
        videoUrl: 'https://storage.test/ingredients/videos/edit',
      }),
    ]);
    expect(metadata.get('metadata-edit')).toEqual({ hasAudio: true });
  });

  it('puts the stored sound on the edit while authorized delivery is on', async () => {
    const { audioOverlay, service } = setup({ isDeliveryOn: true });

    await service.applyVoiced('org-1', 'brand-1', 'edit', {
      backgroundKey: 'ingredients/musics/version-1-background',
      speechKey: 'ingredients/musics/version-1-speech',
    });

    // The video has a Library record; its stored sound parts have none.
    expect(audioOverlay.mock.calls.map(([call]) => call)).toEqual([
      expect.objectContaining({
        audioUrl: 'https://storage.test/ingredients/musics/version-1-speech',
        videoUrl: 'https://grant.test/edit',
      }),
      expect.objectContaining({
        audioUrl:
          'https://storage.test/ingredients/musics/version-1-background',
        videoUrl: 'https://grant.test/edit',
      }),
    ]);
  });
});
