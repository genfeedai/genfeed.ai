import { AdMultiplierQuoteService } from '@api/collections/content-runs/services/ad-multiplier-quote.service';
import type { HeldVideoRenderService } from '@api/collections/content-runs/services/held-video-render.service';
import type { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import type { AvatarVideoBillingService } from '@api/collections/videos/services/avatar-video-billing.service';
import type { VoiceChangeService } from '@api/collections/voices/services/voice-change.service';
import type { AgentGenerationEstimateService } from '@api/services/router/agent-generation-estimate.service';
import { MetadataExtension } from '@genfeedai/contracts';
import type { AdMultiplierSelection } from '@genfeedai/contracts/api-types/contracts/ad-multiplier-run.contract';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

const FLASH = MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH;
const KLING = MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4;
const MUSE = MODEL_KEYS.FAL_META_MUSE_VIDEO_2;

const selection = (
  overrides: Partial<AdMultiplierSelection> = {},
): AdMultiplierSelection => ({
  avatars: [{ imageId: 'maya' }],
  changes: [],
  hasOriginalPerson: true,
  languages: ['es'],
  sourceVideoId: 'source',
  ...overrides,
});

/** One category, or Prisma's `{ in: [...] }`. */
function matchesCategory(stored: string, filter: unknown): boolean {
  const wanted =
    typeof filter === 'object' && filter !== null && 'in' in filter
      ? filter.in
      : [filter];
  return Array.isArray(wanted) && wanted.includes(stored);
}

function setup(
  video: {
    category?: string;
    duration?: number;
    height?: number;
    modelUsed?: string | null;
    origin?: string;
    width?: number;
  } = {},
) {
  const metadata = {
    duration: video.duration ?? 15,
    extension: MetadataExtension.MP4,
    height: video.height ?? 1280,
    model: null,
    size: 5_000_000,
    width: video.width ?? 720,
  };
  const row = (id: string, category: string, extra = {}) => ({
    brandId: 'brand-1',
    category,
    id,
    isDeleted: false,
    organizationId: 'org-1',
    s3Key: `ingredients/${id}`,
    status: 'GENERATED',
    ...extra,
  });
  const rows = [
    row('source', video.category ?? 'VIDEO', {
      metadata,
      modelUsed: video.modelUsed === undefined ? FLASH : video.modelUsed,
      origin: video.origin ?? 'GENERATED',
    }),
    row('maya', 'IMAGE'),
    row('other-brand-photo', 'IMAGE', { brandId: 'brand-2' }),
    row('other-org-photo', 'IMAGE', { organizationId: 'org-2' }),
  ];
  const find = async (where: Record<string, unknown>) =>
    rows.find(
      (candidate) =>
        candidate.id === where.id &&
        candidate.brandId === where.brandId &&
        candidate.organizationId === where.organizationId &&
        matchesCategory(candidate.category, where.category),
    ) ?? null;
  const translatedSeconds: number[] = [];
  const service = new AdMultiplierQuoteService(
    asPrismaService({
      ingredient: {
        findFirst: ({ where }: { where: Record<string, unknown> }) =>
          find(where),
      },
    }),
    { findOne: find } as unknown as IngredientsService,
    {
      estimateWithSnapshot: async ({ modelKey }: { modelKey: string }) => ({
        credits: 284,
        isAvailable: true,
        modelKey,
      }),
    } as unknown as AgentGenerationEstimateService,
    {
      billingMode: async () => 'platform',
    } as unknown as HeldVideoRenderService,
    {
      quoteVideoTranslation: async (_org: string, seconds: number) => {
        translatedSeconds.push(seconds);
        return { billingMode: 'platform', credits: 41 };
      },
    } as unknown as AvatarVideoBillingService,
    {
      resolve: async (org: string, brand: string, voiceId: string) => {
        if (`${org}/${brand}/${voiceId}` !== 'org-1/brand-1/maya-voice')
          throw new BadRequestException('Voice refused');
      },
    } as unknown as VoiceChangeService,
  );
  const quote = (
    picked: Partial<AdMultiplierSelection> = {},
    organizationId = 'org-1',
    brandId = 'brand-1',
  ) => service.quote(organizationId, brandId, selection(picked));
  return { quote, translatedSeconds };
}

describe('AdMultiplierQuoteService', () => {
  it('adds up one edit and a translation of each person', async () => {
    const { quote } = setup();

    const result = await quote();

    expect(result.total).toBe(284 + 2 * 41);
    expect(result.versions.map(({ credits }) => credits)).toEqual([
      41, 284, 41,
    ]);
  });

  it('takes an avatar video as the original', async () => {
    const { quote } = setup({ category: 'AVATAR' });

    expect((await quote()).total).toBe(284 + 2 * 41);
  });

  it('refuses an original that is not a video', async () => {
    const { quote } = setup({ category: 'IMAGE' });

    await expect(quote()).rejects.toThrow('Choose a finished Library video');
  });

  it('prices translations for an edit that comes back slightly longer', async () => {
    const { quote, translatedSeconds } = setup({ duration: 15 });

    await quote();

    expect(translatedSeconds).toEqual([16]);
  });

  it.each([
    ['its own model', { modelUsed: MUSE }, MUSE, 'same_as_original'],
    [
      'Flash for an upload',
      { modelUsed: null, origin: 'UPLOADED' },
      FLASH,
      'original_is_upload',
    ],
    [
      'Flash when the original model cannot edit',
      { modelUsed: 'acme/text-only' },
      FLASH,
      'original_model_cannot_edit',
    ],
    [
      'Kling 4.0 above 20 seconds',
      { duration: 25, modelUsed: null },
      KLING,
      'original_is_upload',
    ],
    [
      'Kling 4.0 when the original model takes no video this long',
      { duration: 25, modelUsed: FLASH },
      KLING,
      'original_model_cannot_edit',
    ],
  ])('uses %s', async (_name, video, modelKey, reason) => {
    const { quote } = setup(video);

    expect((await quote()).model).toMatchObject({ modelKey, reason });
  });

  it('keeps Full HD on Kling 4.0', async () => {
    const { quote } = setup({ height: 1920, modelUsed: null, width: 1080 });

    expect((await quote()).model).toMatchObject({
      modelKey: KLING,
      resolution: '1080p',
    });
  });

  it('checks a picked voice and adds no credits for it', async () => {
    const { quote } = setup();
    const withVoice = (voiceId: string) =>
      quote({ avatars: [{ imageId: 'maya', voiceId }] });

    const [plain, voiced] = [await quote(), await withVoice('maya-voice')];

    expect(voiced.total).toBe(plain.total);
    expect(voiced.inputHash).not.toBe(plain.inputHash);
    await expect(withVoice('other-brand-voice')).rejects.toThrow(
      'Voice refused',
    );
  });

  it('needs no edit model when only the language changes', async () => {
    const { quote } = setup();

    const result = await quote({ avatars: [] });

    expect(result.model).toBeNull();
    expect(result.total).toBe(41);
  });

  it('gives a different price hash when the selection changes', async () => {
    const { quote } = setup();

    const [first, same, other] = [
      await quote(),
      await quote(),
      await quote({ languages: ['de'] }),
    ];

    expect(same.inputHash).toBe(first.inputHash);
    expect(other.inputHash).not.toBe(first.inputHash);
  });

  it.each([
    ['another organization', 'org-2', 'brand-1'],
    ['another brand', 'org-1', 'brand-2'],
  ])('refuses a source video from %s', async (_name, organizationId, brand) => {
    const { quote } = setup();

    await expect(quote({}, organizationId, brand)).rejects.toThrow(
      'finished Library video of this brand',
    );
  });

  it.each([
    [
      'avatar of another brand',
      { avatars: [{ imageId: 'other-brand-photo' }] },
    ],
    [
      'avatar of another organization',
      { avatars: [{ imageId: 'other-org-photo' }] },
    ],
    [
      'product photo of another brand',
      {
        changes: [
          {
            imageId: 'other-brand-photo',
            instruction: 'the new bottle',
            kind: 'product' as const,
          },
        ],
      },
    ],
  ])('refuses an %s', async (_name, picked) => {
    const { quote } = setup();

    await expect(quote(picked)).rejects.toThrow('owned by this organization');
  });
});
