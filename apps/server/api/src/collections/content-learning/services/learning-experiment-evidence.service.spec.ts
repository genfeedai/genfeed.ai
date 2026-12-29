import { LearningExperimentEvidenceService } from '@api/collections/content-learning/services/learning-experiment-evidence.service';
import {
  createLineageWorld,
  ORG,
  OTHER_ORG,
} from '@api/collections/content-learning/services/learning-lineage.world.testing';
import type { Row } from '@api/shared/testing/in-memory-tables';

vi.unmock('@genfeedai/prisma');

type AppendInput = Parameters<LearningExperimentEvidenceService['append']>[0];

const ATTEMPT = {
  allocationWeights: [0.5, 0.5],
  attemptId: 'attempt-1',
  model: 'model-1',
  opportunityIds: ['opportunity-1', 'opportunity-2'],
  organizationId: ORG,
  provider: 'provider-1',
  startedAt: new Date('2026-10-01T08:00:00Z'),
};

const artifact: AppendInput = {
  eventKey: 'artifact-1',
  occurredAt: new Date('2026-10-01T07:00:00Z'),
  opportunityId: 'opportunity-1',
  organizationId: ORG,
  payload: {
    artifactHash: 'hash-1',
    generationClosed: true,
    ingredientVersions: [],
    kind: 'artifact',
    textNonempty: true,
  },
  sourceId: 'decision-1',
  sourceKind: 'decision',
  sourceRevision: '1',
};

/** Two opportunities of one experiment, and the decision behind the first. */
function createWorld() {
  const world = createLineageWorld();
  const { tables } = world;
  for (const number of [1, 2])
    tables.insert('contentLearningOpportunity', {
      brandId: 'brand-1',
      credentialId: 'credential-1',
      enrollmentId: `enrollment-${number}`,
      experimentId: 'experiment-1',
      id: `opportunity-${number}`,
      organizationId: ORG,
      specHash: 'spec-1',
    });
  tables.insert('contentLearningDecision', {
    id: 'decision-1',
    organizationId: ORG,
    payloadHash: 'decision-hash',
  });
  return {
    ...world,
    evidence: new LearningExperimentEvidenceService(
      world.prisma,
      world.dependencies,
    ),
    events: () => tables.table('contentLearningExperimentEvent'),
    /** The provider's bill for the attempt. */
    bill: (columns: Row = {}, table = 'llmVendorCost') =>
      tables.insert(table, {
        costEvidence: 'observed',
        id: 'ledger-1',
        learningAttemptId: ATTEMPT.attemptId,
        organizationId: ORG,
        updatedAt: new Date('2026-10-01T09:00:00Z'),
        vendorCostMicros: 100,
        ...columns,
      }),
  };
}

type World = ReturnType<typeof createWorld>;

const settle = (world: World, ledgerKind: 'llm' | 'media' = 'llm') =>
  world.evidence.recordCostSettlement({
    attemptId: ATTEMPT.attemptId,
    ledgerId: 'ledger-1',
    ledgerKind,
    organizationId: ORG,
  });

const settlements = (world: World) =>
  world.events().filter((event) => event.kind === 'cost_settlement');

describe('storing evidence of an experiment', () => {
  it('stores the event under its opportunity and links it to its source', async () => {
    const world = createWorld();

    const event = await world.evidence.append(artifact);

    expect(world.events()).toMatchObject([
      {
        brandId: 'brand-1',
        credentialId: 'credential-1',
        enrollmentId: 'enrollment-1',
        eventKey: 'artifact-1',
        experimentId: 'experiment-1',
        id: event.id,
        kind: 'artifact',
        occurredAt: artifact.occurredAt,
        opportunityId: 'opportunity-1',
        organizationId: ORG,
        payload: artifact.payload,
      },
    ]);
    expect(world.sourcesOf('experiment-event', event.id)).toEqual([
      {
        id: 'decision-1',
        kind: 'decision',
        organizationId: ORG,
        version: 'decision-hash',
      },
    ]);
  });

  it('answers a repeated event with the stored one', async () => {
    const world = createWorld();
    const event = await world.evidence.append(artifact);

    await expect(world.evidence.append(artifact)).resolves.toEqual(event);

    expect(world.events()).toHaveLength(1);
  });

  it.each<[string, Partial<AppendInput>]>([
    ['time', { occurredAt: new Date('2026-10-02') }],
    ['source', { sourceId: 'decision-2' }],
    ['source revision', { sourceRevision: '2' }],
    [
      'content',
      {
        payload: {
          artifactHash: 'hash-2',
          generationClosed: true,
          ingredientVersions: [],
          kind: 'artifact',
          textNonempty: true,
        },
      },
    ],
  ])('refuses a known event with another %s', async (_what, change) => {
    const world = createWorld();
    await world.evidence.append(artifact);

    await expect(
      world.evidence.append({ ...artifact, ...change }),
    ).rejects.toThrow('Immutable event key payload conflict');

    expect(world.events()).toHaveLength(1);
  });

  it.each<[string, Partial<AppendInput>]>([
    ['another organization', { organizationId: OTHER_ORG }],
    ['no known opportunity', { opportunityId: 'missing' }],
  ])('refuses evidence for %s', async (_whose, change) => {
    const world = createWorld();

    await expect(
      world.evidence.append({ ...artifact, ...change }),
    ).rejects.toThrow('Opportunity scope mismatch');

    expect(world.events()).toEqual([]);
  });

  it.each<[string, Partial<AppendInput>, string]>([
    [
      'of an unknown kind',
      { sourceKind: 'rumour' },
      'Invalid dependency identity',
    ],
    [
      'that does not exist',
      { sourceId: 'missing' },
      'Pinned dependency identity unavailable',
    ],
  ])(
    'stores nothing when the source is one %s',
    async (_which, change, reason) => {
      const world = createWorld();

      await expect(
        world.evidence.append({ ...artifact, ...change }),
      ).rejects.toThrow(reason);

      expect(world.events()).toEqual([]);
    },
  );

  it('links a source that belongs to no organization without one', async () => {
    const world = createWorld();

    const event = await world.evidence.append({
      ...artifact,
      sourceId: 'rl-experiment-v1',
      sourceKind: 'config',
    });

    expect(world.sourcesOf('experiment-event', event.id)).toMatchObject([
      { kind: 'config', organizationId: null },
    ]);
  });

  it.each([
    ['llm-ledger', 'llmVendorCost', 'llm_vendor_cost'],
    ['media-ledger', 'mediaVendorCost', 'media_vendor_cost'],
  ])('reads the older source name %s', async (sourceKind, table, kind) => {
    const world = createWorld();
    world.bill({}, table);

    const event = await world.evidence.append({
      ...artifact,
      sourceId: 'ledger-1',
      sourceKind,
    });

    expect(world.sourcesOf('experiment-event', event.id)).toMatchObject([
      { id: 'ledger-1', kind },
    ]);
  });

  it('takes the locks of the organization before it reads', async () => {
    const world = createWorld();

    await world.evidence.append(artifact);

    expect(world.statements.slice(0, 3)).toEqual([
      'SELECT pg_advisory_xact_lock_shared(5728, 1)::text',
      `SELECT pg_advisory_xact_lock_shared(5729::int, hashtext(${ORG}))::text`,
      'contentLearningOpportunity.findFirst',
    ]);
  });

  it('reads and stores nothing without its lock', async () => {
    const world = createWorld();
    world.database.failure = new Error('lock timeout');

    await expect(world.evidence.append(artifact)).rejects.toThrow(
      'lock timeout',
    );

    expect(world.statements).toEqual([]);
    expect(world.events()).toEqual([]);
  });
});

describe('correcting evidence', () => {
  /** An event with a reward that was worked out from it. */
  async function withReward() {
    const world = createWorld();
    const original = await world.evidence.append(artifact);
    const reward = world.tables.insert('contentLearningReward', {
      id: 'reward-1',
      organizationId: ORG,
      status: 'complete',
      version: 1,
    });
    await world.link(
      { id: original.id, kind: 'experiment-event', organizationId: ORG },
      { id: 'reward-1', kind: 'reward', organizationId: ORG },
    );
    world.statements.length = 0;
    return { ...world, original, reward };
  }

  const correction = (supersedesId: string): AppendInput => ({
    ...artifact,
    eventKey: 'artifact-1-corrected',
    supersedesId,
  });

  it('stores the correction and rejects what was built on the original', async () => {
    const world = await withReward();

    await world.evidence.append(correction(world.original.id));

    expect(world.events()).toMatchObject([
      { id: world.original.id },
      { supersedesId: world.original.id },
    ]);
    expect(world.reward.status).toBe('invalid_source');
  });

  it('locks out every other learning change before it reads', async () => {
    const world = await withReward();

    await world.evidence.append(correction(world.original.id));

    expect(world.statements.slice(0, 2)).toEqual([
      'SELECT pg_advisory_xact_lock(5728, 1)::text',
      'contentLearningOpportunity.findFirst',
    ]);
  });

  it('rejects nothing again when the same correction is repeated', async () => {
    const world = await withReward();
    const corrected = await world.evidence.append(
      correction(world.original.id),
    );
    world.reward.status = 'complete';

    await expect(
      world.evidence.append(correction(world.original.id)),
    ).resolves.toEqual(corrected);

    expect(world.reward.status).toBe('complete');
  });

  it('refuses to correct the event of another opportunity', async () => {
    const world = await withReward();

    await expect(
      world.evidence.append({
        ...correction(world.original.id),
        opportunityId: 'opportunity-2',
      }),
    ).rejects.toThrow('Correction scope mismatch');

    expect(world.events()).toHaveLength(1);
    expect(world.reward.status).toBe('complete');
  });

  it('keeps what was built on the original when the correction fails', async () => {
    const world = await withReward();

    await expect(
      world.evidence.append({
        ...correction(world.original.id),
        sourceId: 'missing',
      }),
    ).rejects.toThrow('Pinned dependency identity unavailable');

    expect(world.events()).toHaveLength(1);
    expect(world.reward.status).toBe('complete');
  });
});

describe('the cost of an attempt', () => {
  it('is announced for each opportunity it serves', async () => {
    const world = createWorld();

    await expect(world.evidence.recordCostAttempt(ATTEMPT)).resolves.toBe(
      'attempt-1',
    );

    expect(world.events()).toMatchObject(
      ATTEMPT.opportunityIds.map((opportunityId) => ({
        occurredAt: ATTEMPT.startedAt,
        opportunityId,
        payload: {
          allocationWeights: [0.5, 0.5],
          attemptId: 'attempt-1',
          kind: 'cost_attempt',
          model: 'model-1',
          opportunityIds: ATTEMPT.opportunityIds,
          provider: 'provider-1',
          startedAt: '2026-10-01T08:00:00.000Z',
        },
        sourceId: 'attempt-1',
        sourceKind: 'provider_attempt',
      })),
    );
  });

  it('gets its own id when the caller has none', async () => {
    const world = createWorld();
    const { attemptId: _, ...attempt } = ATTEMPT;

    const first = await world.evidence.recordCostAttempt(attempt);
    const second = await world.evidence.recordCostAttempt(attempt);

    expect(second).not.toBe(first);
    expect(new Set(world.events().map((event) => event.sourceId))).toEqual(
      new Set([first, second]),
    );
  });

  it('is completed by a retry after it stopped halfway', async () => {
    const world = createWorld();
    const second = world.tables.table('contentLearningOpportunity')[1];
    second.isDeleted = true;
    await expect(world.evidence.recordCostAttempt(ATTEMPT)).rejects.toThrow(
      'Opportunity scope mismatch',
    );
    second.isDeleted = false;

    await world.evidence.recordCostAttempt(ATTEMPT);

    expect(world.events().map((event) => event.opportunityId)).toEqual(
      ATTEMPT.opportunityIds,
    );
  });

  it.each([
    ['no opportunity', { allocationWeights: [], opportunityIds: [] }],
    ['a missing share', { allocationWeights: [0.5] }],
    ['unequal shares', { allocationWeights: [0.7, 0.3] }],
    ['a share that is no number', { allocationWeights: [0.5, Number.NaN] }],
  ])('is refused with %s', async (_reason, change) => {
    const world = createWorld();

    await expect(
      world.evidence.recordCostAttempt({ ...ATTEMPT, ...change }),
    ).rejects.toThrow('Equal immutable allocation required');

    expect(world.events()).toEqual([]);
  });
});

describe('settling the cost of an attempt', () => {
  async function attempted() {
    const world = createWorld();
    await world.evidence.recordCostAttempt(ATTEMPT);
    return world;
  }

  it.each([
    ['llm', 'llmVendorCost', 'llm_vendor_cost'],
    ['media', 'mediaVendorCost', 'media_vendor_cost'],
  ] as const)(
    'stores the %s bill for each opportunity and links it',
    async (ledgerKind, table, sourceKind) => {
      const world = await attempted();
      const bill = world.bill({}, table);

      const fingerprint = await settle(world, ledgerKind);

      expect(settlements(world)).toMatchObject(
        ATTEMPT.opportunityIds.map((opportunityId) => ({
          occurredAt: bill.updatedAt,
          opportunityId,
          payload: {
            attemptId: 'attempt-1',
            costEvidence: 'observed',
            ledgerFingerprint: fingerprint,
            ledgerId: 'ledger-1',
            ledgerKind,
            terminal: true,
            vendorCostMicros: 100,
          },
          sourceRevision: fingerprint,
        })),
      );
      const [first] = settlements(world);
      expect(
        world.sourcesOf('experiment-event', String(first.id)),
      ).toMatchObject([{ id: 'ledger-1', kind: sourceKind }]);
    },
  );

  it.each([
    ['pending', { costEvidence: 'pending', vendorCostMicros: 0 }, 0, false],
    ['calculated', { costEvidence: 'calculated' }, 100, true],
    ['byok', { costEvidence: 'byok' }, 100, true],
    ['unknown', { costEvidence: null }, 100, true],
    ['unknown', { costEvidence: 'guessed' }, 100, true],
    ['observed', { vendorCostMicros: -1 }, null, true],
    ['observed', { vendorCostMicros: 0.5 }, null, true],
  ])(
    'reads a bill as %s from %o',
    async (costEvidence, columns, vendorCostMicros, terminal) => {
      const world = await attempted();
      world.bill(columns);

      await settle(world);

      expect(settlements(world)[0].payload).toMatchObject({
        costEvidence,
        terminal,
        vendorCostMicros,
      });
    },
  );

  it('stores an unchanged bill once and a changed one again', async () => {
    const world = await attempted();
    const bill = world.bill({ costEvidence: 'pending', vendorCostMicros: 0 });
    const pending = await settle(world);
    await settle(world);
    expect(settlements(world)).toHaveLength(2);

    Object.assign(bill, {
      costEvidence: 'observed',
      updatedAt: new Date('2026-10-01T10:00:00Z'),
      vendorCostMicros: 250,
    });
    await expect(settle(world)).resolves.not.toBe(pending);

    expect(
      settlements(world).map(
        (event) => (event.payload as Row).vendorCostMicros,
      ),
    ).toEqual([0, 0, 250, 250]);
  });

  it("refuses another organization's bill", async () => {
    const world = await attempted();
    world.bill({ organizationId: OTHER_ORG });

    await expect(settle(world)).rejects.toThrow(
      'Scoped persisted ledger row required',
    );

    expect(settlements(world)).toEqual([]);
  });

  it('refuses a bill for an attempt that was never announced', async () => {
    const world = createWorld();
    world.bill();

    await expect(settle(world)).rejects.toThrow(
      'Cost attempt must precede settlement',
    );
  });
});
