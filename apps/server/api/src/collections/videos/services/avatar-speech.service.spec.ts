import { AvatarSpeechService } from '@api/collections/videos/services/avatar-speech.service';
import { withAvatarSpeech } from '@api/collections/videos/utils/avatar-speech-data.util';
import type { MediaVendorCostLedgerService } from '@api/services/media-vendor-cost/media-vendor-cost-ledger.service';
import type { WhisperService } from '@api/services/whisper/whisper.service';
import { IngredientCategory, IngredientStatus } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it, vi } from 'vitest';

const caller = { organizationId: 'org-1' };
const heard = [
  { endSeconds: 0.5, startSeconds: 0.1, text: 'hello' },
  { endSeconds: 1.2, startSeconds: 0.6, text: 'genfeed' },
];

function setup(overrides: Record<string, unknown> = {}) {
  const row = {
    brandId: 'brand-1',
    category: IngredientCategory.AVATAR as string,
    id: 'video-1',
    isDeleted: false,
    metadata: { duration: 2, result: null },
    organizationId: 'org-1',
    providerData: { generationEntry: 'studio' } as unknown,
    s3Key: 'ingredients/avatars/video-1.mp4',
    status: IngredientStatus.GENERATED as string,
    ...overrides,
  };
  const matches = (where: Record<string, unknown>) =>
    Object.entries(where).every(([key, value]) => {
      const actual = row[key as keyof typeof row];
      const allowed = (value as { in?: unknown[] } | null)?.in;
      return allowed ? allowed.includes(actual) : actual === value;
    });
  const prisma = {
    ingredient: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) =>
        matches(where) ? row : null,
      update: async (input: {
        data: { providerData: unknown };
        where: Record<string, unknown>;
      }) => {
        if (!matches(input.where)) throw new Error('Record not found');
        row.providerData = input.data.providerData;
      },
    },
  };
  const transcribeVideoWords = vi.fn(async () => heard);
  const record = vi.fn(async () => undefined);
  const service = new AvatarSpeechService(
    asPrismaService(prisma),
    { transcribeVideoWords } as unknown as WhisperService,
    { record } as unknown as MediaVendorCostLedgerService,
    createMockLogger(),
  );
  return { record, row, service, transcribeVideoWords };
}

describe('AvatarSpeechService', () => {
  it('returns the word times stored with ElevenLabs speech without transcribing', async () => {
    const h = setup({
      providerData: withAvatarSpeech({}, 'Hello Genfeed', [
        { endSeconds: 0.4, startSeconds: 0 },
        { endSeconds: 1, startSeconds: 0.5 },
      ]),
    });

    await expect(h.service.getWords(caller, 'video-1')).resolves.toEqual([
      { endSeconds: 0.4, startSeconds: 0, text: 'Hello' },
      { endSeconds: 1, startSeconds: 0.5, text: 'Genfeed' },
    ]);
    expect(h.transcribeVideoWords).not.toHaveBeenCalled();
  });

  it('transcribes a HeyGen voice once, in the script spelling, and keeps the rest of the record', async () => {
    const h = setup({
      providerData: withAvatarSpeech(
        { generationEntry: 'studio' },
        'Hello, Genfeed!',
      ),
    });
    const expected = [
      { endSeconds: 0.5, startSeconds: 0.1, text: 'Hello,' },
      { endSeconds: 1.2, startSeconds: 0.6, text: 'Genfeed!' },
    ];

    await expect(h.service.getWords(caller, 'video-1')).resolves.toEqual(
      expected,
    );
    await expect(h.service.getWords(caller, 'video-1')).resolves.toEqual(
      expected,
    );

    expect(h.transcribeVideoWords).toHaveBeenCalledTimes(1);
    expect(h.transcribeVideoWords).toHaveBeenCalledWith(
      'video-1',
      { metadata: h.row.metadata, s3Key: h.row.s3Key },
      'org-1',
    );
    expect(h.record).toHaveBeenCalledTimes(1);
    expect(h.row.providerData).toMatchObject({ generationEntry: 'studio' });
  });

  it('keeps the words heard when uploaded audio came without a script', async () => {
    const h = setup();

    await expect(h.service.getWords(caller, 'video-1')).resolves.toEqual(heard);
    await expect(h.service.getWords(caller, 'video-1')).resolves.toEqual(heard);
    expect(h.transcribeVideoWords).toHaveBeenCalledTimes(1);
  });

  it('answers a key limited to the brand of the video', async () => {
    const h = setup();
    await expect(
      h.service.getWords(
        { ...caller, allowedBrandIds: ['brand-1'] },
        'video-1',
      ),
    ).resolves.toEqual(heard);
  });

  it('still answers when the cost ledger is down', async () => {
    const h = setup();
    h.record.mockRejectedValueOnce(new Error('ledger down'));
    await expect(h.service.getWords(caller, 'video-1')).resolves.toEqual(heard);
  });

  it.each([
    ['another organization', { organizationId: 'org-2' }, {}],
    [
      'a brand outside the key limit',
      { allowedBrandIds: ['brand-2'], organizationId: 'org-1' },
      {},
    ],
    ['a video that is not an avatar', caller, { category: 'VIDEO' }],
    ['a deleted video', caller, { isDeleted: true }],
  ])('does not find %s', async (_label, reader, overrides) => {
    const h = setup(overrides);
    await expect(h.service.getWords(reader, 'video-1')).rejects.toMatchObject({
      status: 404,
    });
    expect(h.transcribeVideoWords).not.toHaveBeenCalled();
  });

  it('refuses a video that is still rendering', async () => {
    const h = setup({ status: IngredientStatus.PROCESSING });
    await expect(h.service.getWords(caller, 'video-1')).rejects.toMatchObject({
      status: 400,
    });
    expect(h.transcribeVideoWords).not.toHaveBeenCalled();
  });
});
