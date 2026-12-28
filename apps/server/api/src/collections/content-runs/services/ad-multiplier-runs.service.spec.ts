import type { AdMultiplierQuoteService } from '@api/collections/content-runs/services/ad-multiplier-quote.service';
import { AdMultiplierRunStoreService } from '@api/collections/content-runs/services/ad-multiplier-run-store.service';
import { AdMultiplierRunsService } from '@api/collections/content-runs/services/ad-multiplier-runs.service';
import type { AdMultiplierSoundService } from '@api/collections/content-runs/services/ad-multiplier-sound.service';
import { planAdMultiplierVersions } from '@api/collections/content-runs/services/ad-multiplier-state';
import { HeldVideoRenderService } from '@api/collections/content-runs/services/held-video-render.service';
import type { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import type { VideoGenerationService } from '@api/collections/videos/services/video-generation.service';
import type { VideoTranslationService } from '@api/collections/videos/services/video-translation.service';
import type {
  AdMultiplierRun,
  AdMultiplierSelection,
} from '@genfeedai/contracts/api-types/contracts/ad-multiplier-run.contract';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@sentry/nestjs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sentry/nestjs')>()),
  captureException: vi.fn(),
}));

const ORG = 'org-1';
const BRAND = 'brand-1';
const USER = 'user-1';
const EDIT_PRICE = 284;
const TRANSLATION_PRICE = 41;
const HASH = 'a'.repeat(64);

interface Asset {
  brandId: string;
  id: string;
  metadata: { externalId: string };
  organizationId: string;
  status: string;
}
interface Hold {
  amount: number;
  id: string;
  status: 'released' | 'reserved' | 'settled';
}
interface RunRow {
  brandId: string;
  config: Record<string, unknown>;
  createdAt: Date;
  id: string;
  isDeleted: boolean;
  organizationId: string;
  status: string;
  updatedAt: Date;
}

const selection: AdMultiplierSelection = {
  avatars: [{ imageId: 'maya' }],
  changes: [],
  hasOriginalPerson: true,
  languages: ['es'],
  sourceVideoId: 'source',
};

/** A promise that a test settles by hand. */
function signal() {
  let resolve = () => {};
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function setup() {
  const world = {
    assets: new Map<string, Asset>(),
    balance: 10_000,
    editPrice: EDIT_PRICE,
    holds: new Map<string, Hold>(),
    hasSound: true,
    isSoundFailing: false,
    onHold: undefined as (() => Promise<void>) | undefined,
    onRead: undefined as (() => Promise<void>) | undefined,
    onWrite: undefined as (() => void) | undefined,
    refusedLanguages: new Set<string>(),
    runs: [] as RunRow[],
    soundRestoredOn: [] as string[],
    voicedOn: [] as string[],
    voiceDelay: Promise.resolve(),
    voicesMade: [] as string[],
    translatedFrom: [] as string[],
  };
  const addAsset = (id: string) =>
    world.assets.set(id, {
      brandId: BRAND,
      id,
      metadata: { externalId: `provider-${id}` },
      organizationId: ORG,
      status: 'PROCESSING',
    });
  const hold = (id: string, amount: number) => {
    world.holds.set(id, { amount, id, status: 'reserved' });
    return id;
  };
  const isRow = (row: RunRow, where: Record<string, unknown>) =>
    row.organizationId === where.organizationId &&
    row.brandId === where.brandId &&
    (where.id === undefined || row.id === where.id) &&
    (where.clientRequestId === undefined ||
      row.config.clientRequestId === where.clientRequestId);
  const contentRun = {
    create: async ({ data }: { data: RunRow }) => {
      const row = {
        ...data,
        createdAt: new Date(),
        id: `run-${world.runs.length + 1}`,
        updatedAt: new Date(),
      };
      world.runs.push(row);
      return { id: row.id };
    },
    findFirst: async ({ where }: { where: Record<string, unknown> }) => {
      await world.onRead?.();
      return structuredClone(
        world.runs.find((row) => isRow(row, where)) ?? null,
      );
    },
    updateMany: async ({
      data,
      where,
    }: {
      data: { config: Record<string, unknown> };
      where: Record<string, unknown> & { config: { equals: unknown } };
    }) => {
      const row = world.runs.find(
        (candidate) =>
          isRow(candidate, where) &&
          JSON.stringify(candidate.config) ===
            JSON.stringify(where.config.equals),
      );
      if (!row) return { count: 0 };
      row.config = data.config;
      world.onWrite?.();
      return { count: 1 };
    },
  };
  const prisma = asPrismaService({
    $transaction: async (run: (tx: unknown) => unknown) => run({ contentRun }),
    contentRun,
    ingredient: {
      findFirst: async ({ where }: { where: Record<string, string> }) => {
        const asset = world.assets.get(String(where.id));
        return asset?.organizationId === where.organizationId &&
          asset?.brandId === where.brandId
          ? asset
          : null;
      },
      updateMany: async ({
        data,
        where,
      }: {
        data: { status: string };
        where: { id: string };
      }) => {
        const asset = world.assets.get(where.id);
        if (asset) asset.status = data.status;
        return { count: asset ? 1 : 0 };
      },
    },
  });
  const credits = {
    checkOrganizationCreditsAvailable: async (_org: string, amount: number) =>
      world.balance >= amount,
    findReservationForWorkload: async () => null,
    getOrganizationCreditsBalance: async () => world.balance,
    releaseReservation: async ({
      reservationId,
    }: {
      reservationId: string;
    }) => {
      const held = world.holds.get(reservationId);
      if (held?.status === 'reserved') held.status = 'released';
    },
    reserveCredits: async (input: { amount: number; workloadId: string }) => {
      const id = hold(`kept-${input.workloadId}`, input.amount);
      await world.onHold?.();
      return { id };
    },
    settleReservation: async ({ reservationId }: { reservationId: string }) => {
      const held = world.holds.get(reservationId);
      if (held?.status !== 'reserved') throw new Error('Hold is not open');
      held.status = 'settled';
    },
  } as unknown as CreditsUtilsService;
  const videos = {
    generateVideo: async (
      _user: unknown,
      dto: { sourceActionId: string },
      request: { creditsConfig: Record<string, unknown> },
      onPlaceholder: (id: string) => Promise<void>,
      _scope: unknown,
      onAdmitted: () => Promise<void>,
    ) => {
      const id = `edit-${world.assets.size + 1}`;
      addAsset(id);
      await onPlaceholder(id);
      request.creditsConfig = {
        amount: world.editPrice,
        reservationId: hold(`edit-${dto.sourceActionId}`, world.editPrice),
      };
      await onAdmitted();
      return { data: { id } };
    },
  } as unknown as VideoGenerationService;
  const translated = new Map<string, string>();
  const translations = {
    translateVideo: async (
      user: { organizationId: string },
      videoId: string,
      input: { idempotencyKey: string; languages: string[] },
    ) => {
      const [language] = input.languages;
      if (user.organizationId !== ORG || world.refusedLanguages.has(language))
        throw new Error('Refused');
      const known = translated.get(input.idempotencyKey);
      if (known) return { videos: [{ id: known }] };
      const id = `translation-${world.assets.size + 1}`;
      addAsset(id);
      translated.set(input.idempotencyKey, id);
      world.translatedFrom.push(videoId);
      return { videos: [{ id }] };
    },
  } as unknown as VideoTranslationService;
  const quotes = {
    quote: async (
      _org: string,
      _brand: string,
      picked: AdMultiplierSelection,
    ) => {
      const versions = planAdMultiplierVersions(picked).map((version) => ({
        ...version,
        billingMode: 'platform' as const,
        credits: version.kind === 'edit' ? world.editPrice : TRANSLATION_PRICE,
      }));
      return {
        inputHash: HASH,
        model: {
          modelKey: 'kwaivgi/kling-v4-flash',
          reason: 'same_as_original',
          resolution: '720p',
        },
        total: versions.reduce((sum, version) => sum + version.credits, 0),
        versions,
      };
    },
  } as unknown as AdMultiplierQuoteService;
  const sound = {
    applyVoiced: async (_org: string, _brand: string, edited: string) => {
      if (world.isSoundFailing) throw new Error('ffmpeg failed');
      world.voicedOn.push(edited);
    },
    hasSound: async () => world.hasSound,
    makeVoiced: async (
      _org: string,
      _brand: string,
      input: { voiceId: string },
    ) => {
      world.voicesMade.push(input.voiceId);
      await world.voiceDelay;
      return { backgroundKey: 'background', speechKey: 'speech' };
    },
    restore: async (
      _org: string,
      _brand: string,
      _source: string,
      edited: string,
    ) => {
      if (world.isSoundFailing) throw new Error('ffmpeg failed');
      world.soundRestoredOn.push(edited);
    },
  } as unknown as AdMultiplierSoundService;
  const logger = createMockLogger();
  const service = new AdMultiplierRunsService(
    prisma,
    new AdMultiplierRunStoreService(prisma),
    quotes,
    new HeldVideoRenderService(prisma, {} as never, videos, credits, logger),
    sound,
    translations,
    credits,
    logger,
  );
  const start = (picked = selection, clientRequestId = crypto.randomUUID()) =>
    service.start(ORG, BRAND, USER, {
      clientRequestId,
      inputHash: HASH,
      selection: picked,
    });
  const version = (run: AdMultiplierRun, lookId: string, language?: string) => {
    const found = run.versions
      .filter(
        (item) =>
          item.lookId === lookId && item.language === (language ?? null),
      )
      .at(-1);
    if (!found) throw new Error(`No ${lookId} ${language}`);
    return found;
  };
  const finish = (assetId: string | undefined, status = 'GENERATED') => {
    const asset = world.assets.get(String(assetId));
    if (!asset) throw new Error(`No asset ${assetId}`);
    asset.status = status;
  };
  const total = (status: Hold['status']) =>
    [...world.holds.values()]
      .filter((held) => held.status === status)
      .reduce((sum, held) => sum + held.amount, 0);
  const advance = (run: AdMultiplierRun) => service.advance(ORG, BRAND, run.id);
  return { advance, finish, service, start, total, version, world };
}

describe('AdMultiplierRunsService', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-28T12:00:00.000Z') });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('translates the original at once and an avatar only when it is ready', async () => {
    const { advance, finish, start, version, world } = setup();

    const started = await start();
    expect(version(started, 'original', 'es').state).toBe('submitted');
    expect(version(started, 'maya').state).toBe('submitted');
    expect(version(started, 'maya', 'es').state).toBe('pending');
    expect(world.translatedFrom).toEqual(['source']);

    const editId = version(started, 'maya').assetId;
    finish(editId);
    const advanced = await advance(started);

    expect(version(advanced, 'maya')).toMatchObject({
      billing: 'settled',
      state: 'ready',
    });
    expect(world.soundRestoredOn).toEqual([editId]);
    expect(world.translatedFrom).toEqual(['source', editId]);
  });

  it('holds the waiting translations when the run starts', async () => {
    const { start, total } = setup();

    await start();

    expect(total('reserved')).toBe(EDIT_PRICE + TRANSLATION_PRICE);
  });

  it('lets go of a hold that was saved after the cron read the version', async () => {
    const { service, start, total, version, world } = setup();
    const cronIsAboutToClaim = signal();
    const holdIsSaved = signal();
    let cron: Promise<AdMultiplierRun> | undefined;
    world.onHold = async () => {
      let reads = 0;
      // The cron reads the run, then the version, then claims it.
      world.onRead = async () => {
        reads += 1;
        if (reads !== 3) return;
        cronIsAboutToClaim.resolve();
        await holdIsSaved.promise;
      };
      world.onWrite = holdIsSaved.resolve;
      cron = service.advance(ORG, BRAND, 'run-1');
      await cronIsAboutToClaim.promise;
    };

    await start({ ...selection, avatars: [], languages: ['es'] });
    const advanced = await cron;

    expect(advanced && version(advanced, 'original', 'es').state).toBe(
      'submitted',
    );
    expect(world.translatedFrom).toEqual(['source']);
    expect(total('reserved')).toBe(0);
    expect(total('released')).toBe(TRANSLATION_PRICE);
  });

  it('charges nothing for a failed avatar or the translations it blocks', async () => {
    const { advance, finish, start, total, version, world } = setup();
    const started = await start();

    finish(version(started, 'maya').assetId, 'FAILED');
    const advanced = await advance(started);

    expect(version(advanced, 'maya')).toMatchObject({
      billing: 'released',
      state: 'failed',
    });
    expect(version(advanced, 'maya', 'es')).toMatchObject({
      billing: 'released',
      errorCode: 'AD_VERSION_AVATAR_FAILED',
      state: 'failed',
    });
    expect(version(advanced, 'original', 'es').state).toBe('submitted');
    expect(total('settled')).toBe(0);
    expect(total('reserved')).toBe(0);
    expect(world.translatedFrom).toEqual(['source']);
  });

  it('refunds an edit whose original sound cannot be put back', async () => {
    const { advance, finish, start, total, version, world } = setup();
    const started = await start();
    world.isSoundFailing = true;
    finish(version(started, 'maya').assetId);

    await advance(started);
    const second = await advance(started);
    expect(version(second, 'maya').state).toBe('submitted');
    const third = await advance(started);

    expect(version(third, 'maya')).toMatchObject({
      billing: 'released',
      errorCode: 'AD_VERSION_SOUND_FAILED',
      state: 'failed',
    });
    expect(total('settled')).toBe(0);
  });

  describe('with a voice for the avatar', () => {
    const voiced: AdMultiplierSelection = {
      ...selection,
      avatars: [{ imageId: 'maya', voiceId: 'maya-voice' }],
    };
    /** The voice is made outside the request; let it finish. */
    const settle = () => vi.advanceTimersByTimeAsync(0);

    it('charges and translates the edit only once it has the new voice', async () => {
      const { advance, finish, start, total, version, world } = setup();
      const started = await start(voiced);
      const editId = version(started, 'maya').assetId;
      finish(editId);

      const waiting = await advance(started);
      expect(version(waiting, 'maya').state).toBe('submitted');
      expect(total('settled')).toBe(0);
      expect(world.translatedFrom).toEqual(['source']);
      await settle();
      const finished = await advance(started);

      expect(version(finished, 'maya')).toMatchObject({
        billing: 'settled',
        state: 'ready',
      });
      expect(world.voicedOn).toEqual([editId]);
      expect(world.soundRestoredOn).toEqual([]);
      expect(world.translatedFrom).toEqual(['source', editId]);
    });

    it('makes the voice once and refunds the edit when it cannot be used', async () => {
      const { advance, finish, start, total, version, world } = setup();
      const started = await start(voiced);
      world.isSoundFailing = true;
      finish(version(started, 'maya').assetId);

      for (let attempt = 0; attempt < 3; attempt++) {
        await advance(started);
        await settle();
      }
      const failed = await advance(started);

      expect(world.voicesMade).toEqual(['maya-voice']);
      expect(version(failed, 'maya')).toMatchObject({
        billing: 'released',
        errorCode: 'AD_VERSION_VOICE_FAILED',
        state: 'failed',
      });
      expect(total('settled')).toBe(0);
    });

    it('does not pay for a second voice while a slow one is still being made', async () => {
      const { advance, finish, start, version, world } = setup();
      const started = await start(voiced);
      let finishVoice = () => {};
      world.voiceDelay = new Promise((resolve) => {
        finishVoice = resolve;
      });
      finish(version(started, 'maya').assetId);

      await advance(started);
      await vi.advanceTimersByTimeAsync(15 * 60_000);
      await advance(started);
      finishVoice();
      await settle();

      expect(world.voicesMade).toEqual(['maya-voice']);
      expect(version(await advance(started), 'maya').state).toBe('ready');
    });

    it('refuses a voice for a silent video before anything is held', async () => {
      const { start, total, world } = setup();
      world.hasSound = false;

      await expect(start(voiced)).rejects.toThrow('has no sound');
      expect(total('reserved')).toBe(0);
      expect(world.runs).toEqual([]);
    });
  });

  it('charges a finished edit once when several pages poll together', async () => {
    const { advance, finish, start, total, version, world } = setup();
    const started = await start();
    finish(version(started, 'maya').assetId);

    await Promise.all([advance(started), advance(started), advance(started)]);
    const settled = await advance(started);

    expect(version(settled, 'maya').state).toBe('ready');
    expect(total('settled')).toBe(EDIT_PRICE);
    expect(world.soundRestoredOn).toHaveLength(1);
    expect(world.translatedFrom).toHaveLength(2);
  });

  it('returns the same run for a repeated request, even with no credits left', async () => {
    const { start, world } = setup();
    const requestId = crypto.randomUUID();
    const first = await start(selection, requestId);
    world.balance = 0;

    const second = await start(selection, requestId);

    expect(second.id).toBe(first.id);
    expect(world.runs).toHaveLength(1);
  });

  it('starts nothing when the balance does not cover every version', async () => {
    const { start, world } = setup();
    world.balance = EDIT_PRICE + TRANSLATION_PRICE;

    await expect(start()).rejects.toThrow('Insufficient credits');
    expect(world.runs).toHaveLength(0);
    expect(world.assets.size).toBe(0);
  });

  it('leaves the other versions alone when one language is refused', async () => {
    const { start, version, world } = setup();
    world.refusedLanguages.add('es');

    const run = await start({ ...selection, languages: ['es', 'de'] });

    expect(version(run, 'original', 'es').state).toBe('failed');
    expect(version(run, 'original', 'de').state).toBe('submitted');
  });

  it('retries one version at the accepted price and keeps the first take', async () => {
    const { advance, finish, service, start, version, world } = setup();
    const started = await start();
    const first = version(started, 'maya');
    finish(first.assetId);
    await advance(started);

    world.editPrice = EDIT_PRICE + 1;
    await expect(
      service.retry(ORG, BRAND, started.id, first.id, USER, {
        credits: EDIT_PRICE,
      }),
    ).rejects.toThrow(`${EDIT_PRICE + 1} credits`);

    const retried = await service.retry(
      ORG,
      BRAND,
      started.id,
      first.id,
      USER,
      { credits: EDIT_PRICE + 1 },
    );

    expect(version(retried, 'maya').id).not.toBe(first.id);
    expect(retried.versions.find(({ id }) => id === first.id)).toMatchObject({
      assetId: first.assetId,
      state: 'ready',
    });
  });

  it('refuses to retry a version that is still being made', async () => {
    const { service, start, version } = setup();
    const started = await start();

    await expect(
      service.retry(ORG, BRAND, started.id, version(started, 'maya').id, USER, {
        credits: EDIT_PRICE,
      }),
    ).rejects.toThrow('already being made');
  });

  it('keeps only a finished version', async () => {
    const { advance, finish, service, start, version } = setup();
    const started = await start();
    const { assetId, id } = version(started, 'maya');
    const keep = () =>
      service.keep(ORG, BRAND, started.id, id, { isKept: true });

    await expect(keep()).rejects.toThrow('Only a finished version');
    finish(assetId);
    await advance(started);

    expect(version(await keep(), 'maya').isKept).toBe(true);
  });

  it.each([
    ['organization', 'org-2', BRAND],
    ['brand', ORG, 'brand-2'],
  ])('hides a run from another %s', async (_scope, organizationId, brandId) => {
    const { service, start, version } = setup();
    const run = await start();
    const { id } = version(run, 'maya');

    for (const request of [
      () => service.get(organizationId, brandId, run.id),
      () => service.advance(organizationId, brandId, run.id),
      () => service.keep(organizationId, brandId, run.id, id, { isKept: true }),
      () =>
        service.retry(organizationId, brandId, run.id, id, USER, {
          credits: EDIT_PRICE,
        }),
    ])
      await expect(request()).rejects.toThrow('not found');
  });
});
