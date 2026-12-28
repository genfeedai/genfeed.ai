import {
  type GenerationKind,
  GenerationKindAccessService,
  GenerationKindOffException,
} from '@api/shared/services/generation-kind-access/generation-kind-access.service';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it } from 'vitest';

const ALL_ON = {
  isGenerateArticlesEnabled: true,
  isGenerateImagesEnabled: true,
  isGenerateMusicEnabled: true,
  isGenerateVideosEnabled: true,
};

const serviceFor = (rows: Record<string, typeof ALL_ON>) =>
  new GenerationKindAccessService(
    asPrismaService({
      organizationSetting: {
        findUnique: async (query: { where: { organizationId: string } }) =>
          rows[query.where.organizationId] ?? null,
      },
    }),
  );

describe('GenerationKindAccessService', () => {
  it.each([
    ['article', 'isGenerateArticlesEnabled', 'Article'],
    ['image', 'isGenerateImagesEnabled', 'Image'],
    ['music', 'isGenerateMusicEnabled', 'Music'],
    ['video', 'isGenerateVideosEnabled', 'Video'],
  ] as const)(
    'refuses only %s work, in that organization, when it is off',
    async (kind, column, label) => {
      const service = serviceFor({
        off: { ...ALL_ON, [column]: false },
        on: ALL_ON,
      });

      const refusal = service.assertGenerationKindAllowed('off', kind);
      await expect(refusal).rejects.toBeInstanceOf(GenerationKindOffException);
      await expect(refusal).rejects.toMatchObject({
        message: `${label} generation is turned off for this organization. An owner or admin can turn it on in Settings.`,
        status: 403,
      });
      const others = (['article', 'image', 'music', 'video'] as const).filter(
        (other) => other !== kind,
      );
      await expect(
        service.assertGenerationKindAllowed('off', ...others),
      ).resolves.toBeUndefined();
      await expect(
        service.assertGenerationKindAllowed('on', kind),
      ).resolves.toBeUndefined();
    },
  );

  it('gives an organization without settings what a new one starts with', async () => {
    const service = serviceFor({});
    const media: GenerationKind[] = ['image', 'music', 'video'];

    await expect(
      service.assertGenerationKindAllowed('new', ...media),
    ).resolves.toBeUndefined();
    await expect(
      service.assertGenerationKindAllowed('new', 'article'),
    ).rejects.toBeInstanceOf(GenerationKindOffException);
  });
});
