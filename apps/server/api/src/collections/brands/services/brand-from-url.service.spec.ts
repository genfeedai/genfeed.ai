import { createBrandFromUrlWorld } from '@api/collections/brands/services/brand-from-url.world.testing';
import {
  BRAND,
  MEMBER,
  NOW,
  ORG,
  SISTER_ORG,
} from '@api/collections/credits/services/credits.world.testing';
import { AgentBrandContentToolHandler } from '@api/services/agent-orchestrator/tools/agent-brand-content-tool-handler.service';
import { DEFAULT_BRAND_VOICE_ANALYSIS } from '@api/services/knowledge-base/master-prompt-generator.service';
import type { Row } from '@api/shared/testing/in-memory-tables';
import { resolveSafeDestination } from '@libs/security/destination-guard';
import { RequestTimeoutException } from '@nestjs/common';

vi.unmock('@genfeedai/prisma');
vi.mock('@libs/security/destination-guard', async (original) => ({
  ...(await original<object>()),
  resolveSafeDestination: vi.fn(),
}));

const context = { organizationId: ORG, userId: MEMBER };
const input = { url: 'https://example.com' };
const VOICE_FIELDS = [
  'voiceAudience',
  'voiceDoNotSoundLike',
  'voiceMessagingPillars',
  'voiceSampleOutput',
  'voiceStyle',
  'voiceTone',
  'voiceValues',
];

type World = ReturnType<typeof createBrandFromUrlWorld>;
type Field = { currentValue?: unknown; proposedValue?: unknown };
type Fields = Record<string, Field>;

const made = (world: World): Row | undefined =>
  world.credits.rows('brand').find((row) => row.id !== BRAND);
const revisionOf = (world: World): Row | undefined =>
  world.credits.rows('brandOsRevision')[0];
const fieldsOf = (row: Row | undefined): Fields => {
  if (!row) throw new Error('No brand revision was stored');
  return structuredClone((row.content as { fields: Fields }).fields);
};
const money = (world: World) => ({
  balance: world.credits.wallet.balance,
  held: world.credits.wallet.heldAmount,
  holds: world.credits.rows('creditReservation').map((row) => row.status),
});
const run = async (world: World, extra: { approve?: boolean } = {}) => {
  const operation = await world.service.start({ ...input, ...extra }, context);
  return operation.completion;
};

const UNTOUCHED = { balance: 100, held: 0, holds: [] };
const CHARGED = { balance: 99, held: 0, holds: ['SETTLED'] };
const GIVEN_BACK = { balance: 100, held: 0, holds: ['RELEASED'] };

describe('BrandFromUrlService', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    vi.mocked(resolveSafeDestination)
      .mockReset()
      .mockImplementation(async () => ({}) as never);
  });
  afterEach(() => vi.useRealTimers());

  it.each([
    'https://example.com/#fragment',
    'https://example.com/#',
    'https://example.com/?token=x',
    'a'.repeat(2049),
    'https://example.com/\u0001',
    'file:///etc/passwd',
    'http://127.0.0.1/',
    'http://localhost/',
  ])('refuses the address %s before anything is written', async (url) => {
    const world = createBrandFromUrlWorld();

    await expect(world.service.start({ url }, context)).rejects.toThrow(
      'Invalid or blocked URL:',
    );

    expect(made(world)).toBeUndefined();
    expect(money(world)).toEqual(UNTOUCHED);
    expect(world.web.reads).toEqual([]);
  });

  it('refuses an address that resolves to a blocked destination', async () => {
    const world = createBrandFromUrlWorld();
    vi.mocked(resolveSafeDestination).mockRejectedValue(
      new Error('Private address'),
    );

    await expect(world.service.start(input, context)).rejects.toThrow(
      'Invalid or blocked URL: Private address',
    );

    expect(made(world)).toBeUndefined();
    expect(money(world)).toEqual(UNTOUCHED);
  });

  it('gives up on an address check after eight seconds', async () => {
    vi.useFakeTimers({ now: NOW });
    const world = createBrandFromUrlWorld();
    vi.mocked(resolveSafeDestination).mockReturnValue(new Promise(() => {}));
    let outcome = 'waiting';
    world.service.start(input, context).catch((error: Error) => {
      outcome = error.message;
    });

    await vi.advanceTimersByTimeAsync(7999);
    expect(outcome).toBe('waiting');
    await vi.advanceTimersByTimeAsync(1);

    expect(outcome).toBe('Invalid or blocked URL: URL check timed out');
    expect(made(world)).toBeUndefined();
    expect(money(world)).toEqual(UNTOUCHED);
  });

  it('creates no brand for an organization without a credit', async () => {
    const world = createBrandFromUrlWorld();
    world.credits.wallet.balance = 0;

    await expect(world.service.start(input, context)).rejects.toThrow();

    expect(made(world)).toBeUndefined();
    expect(world.web.reads).toEqual([]);
  });

  it('creates the brand with a draft kit in the website voice and charges one credit', async () => {
    const world = createBrandFromUrlWorld();
    let scanned: Fields = {};
    const { reply } = world.model;
    world.model.reply = () => {
      scanned = fieldsOf(revisionOf(world));
      return reply();
    };

    const result = await run(world);

    expect(made(world)).toMatchObject({
      backgroundColor: '#000000',
      fontFamily: 'MONTSERRAT_BLACK',
      label: 'example.com',
      organizationId: ORG,
      primaryColor: '#000000',
      secondaryColor: '#FFFFFF',
      userId: MEMBER,
    });
    expect(made(world)?.agentConfig).toMatchObject({
      voice: { style: 'Concise', tone: 'Bold' },
    });
    expect(world.web.reads).toEqual(['https://example.com/']);
    expect(result).toMatchObject({
      brandId: made(world)?.id,
      reviewUrl: `https://app.example.com/${ORG}/example-com/agent?settings=brand%2Fbrand-kit`,
      revisionId: revisionOf(world)?.id,
      revisionStatus: 'draft',
      scanStatus: 'succeeded',
    });
    expect(result).not.toHaveProperty('voiceAnalysis');
    const saved = fieldsOf(revisionOf(world));
    for (const key of Object.keys(saved).filter(
      (name) => !VOICE_FIELDS.includes(name),
    ))
      expect(saved[key]).toEqual(scanned[key]);
    expect(saved.voiceTone.proposedValue ?? saved.voiceTone.currentValue).toBe(
      'Bold',
    );
    expect(money(world)).toEqual(CHARGED);
    expect(world.credits.rows('creditTransaction')).toMatchObject([
      { amount: 1, brandId: made(world)?.id, organizationId: ORG },
    ]);
  });

  it('approves the kit that carries the website voice when asked to', async () => {
    const world = createBrandFromUrlWorld();

    const result = await run(world, { approve: true });

    expect(result).toMatchObject({ revisionStatus: 'approved' });
    expect(revisionOf(world)).toMatchObject({
      approvedById: MEMBER,
      status: 'APPROVED',
    });
    expect(fieldsOf(revisionOf(world)).voiceTone.currentValue).toBe('Bold');
    expect(money(world)).toEqual(CHARGED);
  });

  it.each([
    ['no profile', 'no profile'],
    ['the placeholder itself', JSON.stringify(DEFAULT_BRAND_VOICE_ANALYSIS)],
  ])(
    'leaves the voice unset when the model answers with %s',
    async (_name, reply) => {
      const world = createBrandFromUrlWorld();
      world.model.reply = () => reply;

      const result = await run(world);

      expect(result).toMatchObject({
        scanStatus: 'succeeded',
        voiceAnalysis: 'unavailable',
      });
      expect(made(world)?.agentConfig).not.toHaveProperty('voice');
      expect(money(world)).toEqual(CHARGED);
    },
  );

  it('keeps the brand and returns the credit when the website has nothing to read', async () => {
    const world = createBrandFromUrlWorld();
    world.web.read = async () => ({});

    const result = await run(world);

    expect(result).toMatchObject({
      brandId: made(world)?.id,
      errorCode: 'brand_scan.no_evidence',
      scanStatus: 'failed',
    });
    expect(result).not.toHaveProperty('revisionId');
    expect(made(world)).toMatchObject({ isDeleted: false });
    expect(world.model.asked).toBe(0);
    expect(money(world)).toEqual(GIVEN_BACK);
  });

  it('returns the credit when the brand cannot be saved', async () => {
    const world = createBrandFromUrlWorld();
    world.credits.world.onQuery = (statement) => {
      if (statement === 'brand.create') throw new Error('create failed');
    };

    await expect(world.service.start(input, context)).rejects.toThrow(
      'create failed',
    );

    expect(money(world)).toEqual(GIVEN_BACK);
  });

  it.each<[string, (world: World) => void, { approve?: boolean }, string]>([
    [
      'the voice analysis times out',
      (world) => {
        world.model.reply = () => {
          throw new RequestTimeoutException('model too slow');
        };
      },
      {},
      'model too slow',
    ],
    [
      'the voice cannot be saved',
      (world) => {
        world.credits.world.onQuery = (statement) => {
          if (statement === 'brand.updateMany') throw new Error('write failed');
        };
      },
      {},
      'write failed',
    ],
    [
      'someone else edits the draft meanwhile',
      (world) => {
        const { reply } = world.model;
        world.model.reply = () => {
          const revision = revisionOf(world) as Row;
          revision.updatedAt = new Date(NOW.getTime() + 60_000);
          return reply();
        };
      },
      {},
      'This revision changed. Reload it before saving.',
    ],
    [
      'the approval cannot be saved',
      (world) => {
        world.credits.world.onQuery = (statement, args) => {
          const data = args.data as Row | undefined;
          if (
            statement === 'brandOsRevision.update' &&
            data?.status === 'APPROVED'
          )
            throw new Error('approval failed');
        };
      },
      { approve: true },
      'approval failed',
    ],
  ])('returns the credit when %s', async (_name, arrange, extra, message) => {
    const world = createBrandFromUrlWorld();
    arrange(world);

    await expect(run(world, extra)).rejects.toThrow(message);

    expect(money(world)).toEqual(GIVEN_BACK);
    expect(world.credits.rows('creditTransaction')).toEqual([]);
  });

  it('reports the original failure when the credit cannot be returned', async () => {
    const world = createBrandFromUrlWorld();
    world.credits.world.onQuery = (statement) => {
      if (statement === 'brand.create') throw new Error('create failed');
      if (statement.startsWith('creditReservation.update'))
        throw new Error('release failed');
    };

    await expect(world.service.start(input, context)).rejects.toThrow(
      'create failed',
    );
    expect(money(world).holds).toEqual(['RESERVED']);
  });

  it('answers the agent while the website is still being read', async () => {
    vi.useFakeTimers({ now: NOW });
    const world = createBrandFromUrlWorld();
    world.credits.seed('user', { id: MEMBER, platformRole: 'USER' });
    const { read } = world.web;
    let finishRead: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      finishRead = resolve;
    });
    world.web.read = async () => {
      await gate;
      return read();
    };
    const handler = new AgentBrandContentToolHandler(
      {} as never,
      {} as never,
      { assertRoles: async () => undefined } as never,
      { hydrate: async () => undefined } as never,
      world.prisma,
      undefined,
      world.service,
    );

    const answer = handler.createBrandFromUrl(input, context);
    await vi.advanceTimersByTimeAsync(20_000);

    expect(await answer).toMatchObject({
      data: { brandId: made(world)?.id, scanStatus: 'running' },
      isBillingDelegated: true,
    });
    expect(money(world)).toMatchObject({ held: 1, holds: ['RESERVED'] });

    finishRead();
    await vi.advanceTimersByTimeAsync(0);

    expect(
      await handler.getBrandScanStatus(
        { brandId: String(made(world)?.id) },
        context,
      ),
    ).toMatchObject({
      creditsUsed: 0,
      data: {
        revisionId: revisionOf(world)?.id,
        revisionStatus: 'draft',
        scanStatus: 'succeeded',
      },
    });
    expect(money(world)).toEqual(CHARGED);
  });

  it.each([
    ['of another organization', { organizationId: SISTER_ORG }],
    ['that was deleted', { isDeleted: true, organizationId: ORG }],
  ])('hides the scan of a brand %s', async (_name, columns) => {
    const world = createBrandFromUrlWorld();
    world.credits.seed('brand', {
      id: 'brand-other',
      label: 'Other',
      slug: 'other',
      ...columns,
    });

    await expect(world.service.get(ORG, 'brand-other')).rejects.toThrow(
      'Brand not found.',
    );
  });
});
