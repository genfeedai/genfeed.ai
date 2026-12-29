import {
  createLineageWorld,
  ORG,
  OTHER_ORG,
} from '@api/collections/content-learning/services/learning-lineage.world.testing';
import { LearningReleaseService } from '@api/collections/content-learning/services/learning-release.service';
import type { Row } from '@api/shared/testing/in-memory-tables';

vi.unmock('@genfeedai/prisma');

const DAY = 24 * 60 * 60 * 1000;
const PASSED = { onlineGatePassed: true, status: 'passed', synthetic: false };

const input = {
  actorId: 'admin-1',
  artifactIds: ['policy-a', 'policy-b'],
  organizationId: ORG,
  reportId: 'run-1',
  requestId: 'create-1',
};

/** A passed evaluation and two policies, each traced back to its data. */
async function createWorld() {
  const world = createLineageWorld();
  const { link, tables } = world;
  tables.insert('contentLearningDataset', {
    id: 'dataset-1',
    manifestHash: 'dataset-hash',
    status: 'ready',
  });
  const run = tables.insert('contentLearningRun', {
    configHash: 'run-hash',
    id: 'run-1',
    report: PASSED,
    status: 'completed',
    synthetic: false,
    type: 'evaluate',
  });
  await link(
    { id: 'rl-reward-v1-experimental', kind: 'config' },
    { id: 'dataset-1', kind: 'dataset' },
  );
  await link(
    { id: 'dataset-1', kind: 'dataset' },
    { id: 'run-1', kind: 'run' },
  );
  const addPolicy = async (id: string, cell: string, version: number) => {
    const policy = tables.insert('contentLearningSharedPolicy', {
      cell,
      id,
      synthetic: false,
      validity: 'valid',
      version,
    });
    await link({ id: 'run-1', kind: 'run' }, { id, kind: 'shared-policy' });
    return policy;
  };
  const policy = await addPolicy('policy-a', 'cell-a', 1);
  await addPolicy('policy-b', 'cell-b', 2);
  const service = new LearningReleaseService(world.prisma, world.dependencies);
  const releases = () => tables.table('contentLearningRelease');
  let requests = 0;

  return {
    ...world,
    policy,
    releases,
    run,
    service,
    operations: () => tables.table('contentLearningOperation'),
    /** A new candidate; returns its stored row. */
    candidate: async (artifactIds = input.artifactIds): Promise<Row> => {
      requests += 1;
      await service.create({
        ...input,
        artifactIds,
        requestId: `candidate-${requests}`,
      });
      return releases()[releases().length - 1];
    },
    control: (release: Row, action: string, change: Row = {}) => {
      requests += 1;
      return service.control({
        action,
        actorId: 'admin-1',
        expectedRevision: Number(release.revision),
        id: String(release.id),
        organizationId: ORG,
        reason: 'Weekly review',
        requestId: `control-${requests}`,
        ...change,
      });
    },
  };
}

type World = Awaited<ReturnType<typeof createWorld>>;

/** Takes a release through its stages, a week apart. */
async function promote(world: World, release: Row, until: string) {
  for (const stage of ['canary', 'limited', 'stable']) {
    vi.setSystemTime(Date.now() + 7 * DAY);
    await world.control(release, stage);
    if (stage === until) return release;
  }
  throw new Error(`Unknown stage ${until}`);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-01T12:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('creating a release', () => {
  it('stores a candidate with its policies, sources and receipt', async () => {
    const world = await createWorld();

    const receipt = await world.service.create(input);

    const [release] = world.releases();
    expect(release).toMatchObject({
      activeCells: [],
      manifest: [
        { cell: 'cell-a', policyId: 'policy-a', version: 1 },
        { cell: 'cell-b', policyId: 'policy-b', version: 2 },
      ],
      recipientSalt: expect.stringMatching(/^[a-f0-9]{64}$/),
      reportId: 'run-1',
      reviewId: 'admin-1',
      stage: 'candidate',
      synthetic: false,
    });
    expect(world.sourcesOf('release', String(release.id))).toEqual([
      { id: 'run-1', kind: 'run', organizationId: null, version: 'run-hash' },
      {
        id: 'policy-a',
        kind: 'shared-policy',
        organizationId: null,
        version: '1',
      },
      {
        id: 'policy-b',
        kind: 'shared-policy',
        organizationId: null,
        version: '2',
      },
    ]);
    expect(receipt).toMatchObject({
      actorId: 'admin-1',
      organizationId: ORG,
      resultReferences: { releaseId: release.id },
      status: 'completed',
      type: 'release-create',
    });
  });

  it('answers a repeated request with its receipt, in any order of policies', async () => {
    const world = await createWorld();
    const receipt = await world.service.create(input);

    await expect(world.service.create(input)).resolves.toEqual(receipt);
    await expect(
      world.service.create({ ...input, artifactIds: ['policy-b', 'policy-a'] }),
    ).resolves.toEqual(receipt);

    expect(world.releases()).toHaveLength(1);
  });

  it('refuses a used request key for other policies', async () => {
    const world = await createWorld();
    await world.service.create(input);

    await expect(
      world.service.create({ ...input, artifactIds: ['policy-a'] }),
    ).rejects.toThrow('Release idempotency payload conflict');

    expect(world.releases()).toHaveLength(1);
  });

  it('keeps the same request key of two admins apart', async () => {
    const world = await createWorld();
    await world.service.create(input);

    await world.service.create({ ...input, actorId: 'admin-2' });

    expect(world.releases()).toHaveLength(2);
  });

  it.each([
    ['is not finished', { status: 'running' }],
    ['is no evaluation', { type: 'fit' }],
    ['was deleted', { isDeleted: true }],
  ])('refuses a report that %s', async (_why, columns) => {
    const world = await createWorld();
    Object.assign(world.run, columns);

    await expect(world.service.create(input)).rejects.toThrow(
      'Completed immutable evaluation required',
    );

    expect(world.releases()).toEqual([]);
  });

  it.each([
    ['is missing', ['policy-a', 'missing']],
    ['is listed twice', ['policy-a', 'policy-a']],
  ])('refuses a list in which a policy %s', async (_why, artifactIds) => {
    const world = await createWorld();

    await expect(
      world.service.create({ ...input, artifactIds }),
    ).rejects.toThrow('Invalid artifact manifest');

    expect(world.releases()).toEqual([]);
  });

  it('refuses an invalid policy', async () => {
    const world = await createWorld();
    world.policy.validity = 'invalid';

    await expect(world.service.create(input)).rejects.toThrow(
      'Invalid artifact manifest',
    );
  });

  it('refuses a report whose data was withdrawn, also for a repeated request', async () => {
    const world = await createWorld();
    await world.service.create(input);
    const [dataset] = world.tables.table('contentLearningDataset');
    dataset.status = 'invalidated';

    await expect(world.service.create(input)).rejects.toThrow(
      'Invalid artifact manifest',
    );
  });

  it.each(['run', 'policy'] as const)(
    'marks the release as synthetic when its %s is',
    async (source) => {
      const world = await createWorld();
      world[source].synthetic = true;

      expect((await world.candidate()).synthetic).toBe(true);
    },
  );

  it('stores nothing when one of its sources cannot be linked', async () => {
    const world = await createWorld();
    // A version of nothing cannot be pinned.
    world.policy.version = 'current';

    await expect(world.service.create(input)).rejects.toThrow(
      'Pinned dependency identity unavailable',
    );

    expect(world.releases()).toEqual([]);
    expect(world.operations()).toEqual([]);
  });

  it('takes the shared locks before it reads', async () => {
    const world = await createWorld();
    world.statements.length = 0;

    await world.service.create(input);

    expect(world.statements.slice(0, 3)).toEqual([
      'SELECT pg_advisory_xact_lock_shared(5728, 1)::text',
      `SELECT pg_advisory_xact_lock_shared(5729::int, hashtext(${ORG}))::text`,
      'contentLearningRun.findFirst',
    ]);
  });
});

describe('moving a release through its stages', () => {
  it('goes from candidate to stable, a week at a time', async () => {
    const world = await createWorld();
    const release = await world.candidate();

    await promote(world, release, 'stable');

    expect(release).toMatchObject({
      activeCells: ['cell-a', 'cell-b'],
      revision: 3,
      stage: 'stable',
      stageStartedAt: new Date(),
    });
    expect(world.operations().slice(1)).toMatchObject(
      ['canary', 'limited', 'stable'].map((stage, index) => ({
        afterRevision: index + 1,
        beforeRevision: index,
        resultReferences: { releaseId: release.id, stage },
        type: 'release-control',
      })),
    );
  });

  it('locks the releases before it reads one', async () => {
    const world = await createWorld();
    const release = await world.candidate();
    world.statements.length = 0;

    await world.control(release, 'canary');

    expect(world.statements[0]).toMatch(
      /FROM content_learning_releases .* FOR UPDATE$/,
    );
  });

  it('stays in a stage for seven full days', async () => {
    const world = await createWorld();
    const release = await promote(world, await world.candidate(), 'canary');
    vi.setSystemTime(Date.now() + 7 * DAY - 1);

    await expect(world.control(release, 'limited')).rejects.toThrow(
      'Stage requires seven days',
    );

    expect(release.stage).toBe('canary');
  });

  it('stays a canary until the online test has passed', async () => {
    const world = await createWorld();
    world.run.report = { ...PASSED, onlineGatePassed: false };
    const release = await promote(world, await world.candidate(), 'canary');
    vi.setSystemTime(Date.now() + 7 * DAY);

    await expect(world.control(release, 'limited')).rejects.toThrow(
      'online gate is inconclusive',
    );

    expect(release.stage).toBe('canary');
  });

  it.each(['limited', 'stable'])('cannot skip to %s', async (stage) => {
    const world = await createWorld();
    const release = await world.candidate();

    await expect(world.control(release, stage)).rejects.toThrow(
      'Invalid stage transition',
    );

    expect(release.stage).toBe('candidate');
  });

  it.each([
    ['no report', null],
    ['a failed report', { ...PASSED, status: 'failed' }],
    ['a report on synthetic data', { ...PASSED, synthetic: true }],
  ])('is not promoted with %s', async (_what, report) => {
    const world = await createWorld();
    world.run.report = report;
    const release = await world.candidate();

    await expect(world.control(release, 'canary')).rejects.toThrow(
      'Promotion requires passed real evaluation',
    );

    expect(release.stage).toBe('candidate');
  });

  it('is not promoted when it is synthetic itself', async () => {
    const world = await createWorld();
    world.policy.synthetic = true;
    const release = await world.candidate();

    await expect(world.control(release, 'canary')).rejects.toThrow(
      'Promotion requires passed real evaluation',
    );
  });

  it('is not promoted once the data behind it was withdrawn', async () => {
    const world = await createWorld();
    const release = await world.candidate();
    const [dataset] = world.tables.table('contentLearningDataset');
    dataset.status = 'invalidated';

    await expect(world.control(release, 'canary')).rejects.toThrow(
      'valid consent dependencies',
    );
  });

  it('retires the release that held one of its cells in the same stage', async () => {
    const world = await createWorld();
    const [sharing, apart] = [
      await world.candidate(['policy-a']),
      await world.candidate(['policy-b']),
    ];
    await world.control(sharing, 'canary');
    await world.control(apart, 'canary');

    const next = await world.candidate(['policy-a']);
    await world.control(next, 'canary');

    expect(sharing).toMatchObject({
      activeCells: [],
      revision: 2,
      stage: 'retired',
    });
    expect(apart).toMatchObject({ activeCells: ['cell-b'], stage: 'canary' });
    expect(next).toMatchObject({ activeCells: ['cell-a'], stage: 'canary' });
  });

  it.each([
    ['pause', 'paused'],
    ['rollback', 'retired'],
  ])('can always %s, also without a passed report', async (action, stage) => {
    const world = await createWorld();
    const release = await promote(world, await world.candidate(), 'canary');
    world.run.report = null;

    await world.control(release, action);

    expect(release).toMatchObject({ activeCells: [], revision: 2, stage });
  });

  it('brings back the release it replaced on a rollback', async () => {
    const world = await createWorld();
    const prior = await world.candidate();
    const release = await world.candidate();
    release.priorReleaseId = prior.id;

    await world.control(release, 'rollback');

    expect(prior).toMatchObject({
      activeCells: ['cell-a', 'cell-b'],
      stage: 'stable',
    });
  });

  it('leaves a replaced release out when it is no longer valid', async () => {
    const world = await createWorld();
    const prior = await world.candidate();
    const release = await world.candidate();
    release.priorReleaseId = prior.id;
    prior.stage = 'invalid';

    await world.control(release, 'rollback');

    expect(prior).toMatchObject({ activeCells: [], stage: 'invalid' });
  });

  it('refuses a decision made on an older revision', async () => {
    const world = await createWorld();
    const release = await world.candidate();
    await world.control(release, 'canary');

    await expect(
      world.control(release, 'pause', { expectedRevision: 0 }),
    ).rejects.toMatchObject({
      response: { currentRevision: 1, reason: 'revision_conflict' },
    });

    expect(release.stage).toBe('canary');
  });

  it('answers a repeated decision with its receipt and changes nothing', async () => {
    const world = await createWorld();
    const release = await world.candidate();
    const decision = { expectedRevision: 0, requestId: 'decision-1' };
    const receipt = await world.control(release, 'canary', decision);

    await expect(world.control(release, 'canary', decision)).resolves.toEqual(
      receipt,
    );
    await expect(world.control(release, 'pause', decision)).rejects.toThrow(
      'Release request key conflict',
    );

    expect(release).toMatchObject({ revision: 1, stage: 'canary' });
  });

  it('refuses an unknown action and an unknown release', async () => {
    const world = await createWorld();
    const release = await world.candidate();

    await expect(world.control(release, 'launch')).rejects.toThrow(
      'Unsupported release control',
    );
    await expect(
      world.control(release, 'canary', { id: 'missing' }),
    ).rejects.toThrow('Release unavailable');
  });
});

describe('which release an account receives', () => {
  const addAccount = (world: World, columns: Row = {}, number = 1) =>
    world.tables.insert('contentLearningAccount', {
      brandId: 'brand-1',
      credentialId: `credential-${number}`,
      id: `account-${number}`,
      mode: 'live',
      organizationId: ORG,
      sharedReleasePreference: 'automatic',
      ...columns,
    });
  const addPreference = (world: World, columns: Row) =>
    world.tables.insert('contentLearningBrandPreference', {
      brandId: 'brand-1',
      organizationId: ORG,
      ...columns,
    });
  const received = async (world: World, cell = 'cell-a', number = 1) =>
    (await world.service.receive(ORG, `credential-${number}`, cell))?.id;
  const stable = async (world: World) =>
    promote(world, await world.candidate(), 'stable');

  it('is the stable one for its cell', async () => {
    const world = await createWorld();
    const release = await stable(world);
    addAccount(world, { mode: 'shadow' });

    await expect(received(world)).resolves.toBe(release.id);
    await expect(received(world, 'cell-x')).resolves.toBeUndefined();
  });

  it('is none for an account of another organization', async () => {
    const world = await createWorld();
    await stable(world);
    addAccount(world, { organizationId: OTHER_ORG });

    await expect(received(world)).resolves.toBeUndefined();
  });

  it.each(['candidate', 'paused'])('is none while it is %s', async (stage) => {
    const world = await createWorld();
    const release =
      stage === 'paused' ? await stable(world) : await world.candidate();
    if (stage === 'paused') await world.control(release, 'pause');
    addAccount(world);

    expect(release.stage).toBe(stage);
    await expect(received(world)).resolves.toBeUndefined();
  });

  it('is none when the one the account chose was paused', async () => {
    const world = await createWorld();
    const release = await stable(world);
    addAccount(world, {
      pinnedReleaseId: release.id,
      sharedReleasePreference: 'pinned',
    });
    await expect(received(world)).resolves.toBe(release.id);

    await world.control(release, 'pause');

    await expect(received(world)).resolves.toBeUndefined();
  });

  it('is none once the data behind it was withdrawn', async () => {
    const world = await createWorld();
    await stable(world);
    addAccount(world);
    const [dataset] = world.tables.table('contentLearningDataset');
    dataset.status = 'invalidated';

    await expect(received(world)).resolves.toBeUndefined();
  });

  it('is none when the account or its brand turned them off', async () => {
    const world = await createWorld();
    const release = await stable(world);
    addAccount(
      world,
      { brandId: 'brand-2', sharedReleasePreference: 'disabled' },
      1,
    );
    addAccount(world, { brandId: 'brand-2' }, 2);
    addAccount(world, {}, 3);
    addPreference(world, { preference: 'disabled' });

    await expect(received(world, 'cell-a', 1)).resolves.toBeUndefined();
    await expect(received(world, 'cell-a', 2)).resolves.toBe(release.id);
    await expect(received(world, 'cell-a', 3)).resolves.toBeUndefined();
  });

  it('is the one the account chose, before the one its brand chose', async () => {
    const world = await createWorld();
    const [ofAccount, ofBrand, newest] = [
      await world.candidate(),
      await world.candidate(),
      await world.candidate(),
    ];
    for (const release of [ofAccount, ofBrand, newest])
      Object.assign(release, { activeCells: ['cell-a'], stage: 'stable' });
    addPreference(world, {
      pinnedReleaseId: ofBrand.id,
      preference: 'pinned',
    });
    addAccount(world, {}, 1);
    addAccount(
      world,
      { pinnedReleaseId: ofAccount.id, sharedReleasePreference: 'pinned' },
      2,
    );

    await expect(received(world, 'cell-a', 1)).resolves.toBe(ofBrand.id);
    await expect(received(world, 'cell-a', 2)).resolves.toBe(ofAccount.id);
  });

  it('reaches a small, growing and steady share of the live accounts', async () => {
    const world = await createWorld();
    const release = await world.candidate();
    release.recipientSalt = 'fixed-salt';
    for (let number = 1; number <= 400; number++) addAccount(world, {}, number);
    addAccount(world, { mode: 'shadow' }, 401);
    const reached = async () => {
      const numbers = Array.from({ length: 401 }, (_, index) => index + 1);
      const ids = await Promise.all(
        numbers.map((number) => received(world, 'cell-a', number)),
      );
      return numbers.filter((_, index) => ids[index] === release.id);
    };

    await promote(world, release, 'canary');
    const canary = await reached();
    await expect(reached()).resolves.toEqual(canary);
    vi.setSystemTime(Date.now() + 7 * DAY);
    await world.control(release, 'limited');
    const limited = await reached();

    // 5% and 25% of 400 accounts, give or take what chance allows.
    expect(Math.abs(canary.length - 20)).toBeLessThan(12);
    expect(Math.abs(limited.length - 100)).toBeLessThan(25);
    expect(limited).toEqual(expect.arrayContaining(canary));
    expect(limited).not.toContain(401);
  });
});
