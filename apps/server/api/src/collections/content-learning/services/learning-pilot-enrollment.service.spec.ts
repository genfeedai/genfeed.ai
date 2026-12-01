import {
  LearningOperationService,
  learningHash,
} from '@api/collections/content-learning/services/learning-operation.service';
import {
  LearningPilotEnrollmentService,
  withdrawLearningPilotEnrollmentsV1,
} from '@api/collections/content-learning/services/learning-pilot-enrollment.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ContentLearningExperimentStatus as ExperimentStatus } from '@genfeedai/contracts';
import {
  learningDescriptorTuple,
  learningRegisteredProfiles,
} from '@genfeedai/harness';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@api/shared/modules/prisma/prisma.service', () => ({
  PrismaService: class {},
}));
vi.mock('@libs/utils/encryption/encryption.util', () => ({
  EncryptionUtil: {
    decrypt: (value: string) => value.replace(/^enc:/, ''),
    encrypt: (value: string) => `enc:${value}`,
  },
}));

type Row = Record<string, unknown> & { id: string };
type Where = Record<string, unknown>;

const NOW = new Date('2026-12-01T12:00:00Z');
const DAY = 86_400_000;
const OWNER = { organizationId: 'org', actorId: 'owner' };
const ADMIN = { organizationId: 'org', actorId: 'admin' };
const SUPERADMIN = { organizationId: 'org', actorId: 'superadmin' };

function isCondition(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !(value instanceof Date) &&
    !Array.isArray(value)
  );
}
function matchesField(actual: unknown, wanted: unknown): boolean {
  if (!isCondition(wanted)) return actual === wanted;
  const time = (value: unknown) => (value as Date).getTime();
  return Object.entries(wanted).every(([operator, operand]) => {
    if (operator === 'in') return (operand as unknown[]).includes(actual);
    if (operator === 'lt') return time(actual) < time(operand);
    if (operator === 'gt') return time(actual) > time(operand);
    throw new Error(`Unsupported filter ${operator}`);
  });
}
function matches(row: Row, where: Where): boolean {
  return Object.entries(where).every(([field, wanted]) =>
    matchesField(row[field], wanted),
  );
}
function applyData(row: Row, data: Where) {
  for (const [field, value] of Object.entries(data)) {
    if (isCondition(value) && 'increment' in value)
      row[field] = (row[field] as number) + (value.increment as number);
    else row[field] = value;
  }
}

/** One in-memory table that evaluates the `where` objects the service sends. */
function table(rows: Row[], defaults: () => Where = () => ({})) {
  let sequence = 0;
  return {
    rows,
    create: async ({ data }: { data: Where }) => {
      sequence += 1;
      const row = {
        id: `row-${sequence}`,
        isDeleted: false,
        ...defaults(),
        ...data,
      } as Row;
      rows.push(row);
      return row;
    },
    findFirst: async ({ where }: { where: Where }) =>
      rows.find((row) => matches(row, where)) ?? null,
    findMany: async ({
      where,
      orderBy,
      take,
    }: {
      where: Where;
      orderBy?:
        | Record<string, 'asc' | 'desc'>
        | Array<Record<string, 'asc' | 'desc'>>;
      take?: number;
    }) => {
      const found = rows.filter((row) => matches(row, where));
      for (const order of [...[orderBy ?? []].flat()].reverse()) {
        const [field, direction] = Object.entries(order)[0];
        found.sort((a, b) => {
          const left =
            a[field] instanceof Date
              ? (a[field] as Date).getTime()
              : String(a[field]);
          const right =
            b[field] instanceof Date
              ? (b[field] as Date).getTime()
              : String(b[field]);
          const sign = left < right ? -1 : left > right ? 1 : 0;
          return direction === 'desc' ? -sign : sign;
        });
      }
      return found.slice(0, take ?? found.length);
    },
    updateMany: async ({ where, data }: { where: Where; data: Where }) => {
      const targets = rows.filter((row) => matches(row, where));
      for (const row of targets) applyData(row, data);
      return { count: targets.length };
    },
  };
}

function memberRows(): Row[] {
  return [
    { userId: 'owner', role: { key: 'owner' } },
    { userId: 'admin', role: { key: 'admin' } },
    { userId: 'viewer', role: { key: 'viewer' } },
  ].map((row, index) => ({
    id: `member-${index}`,
    organizationId: 'org',
    isDeleted: false,
    isActive: true,
    ...row,
  }));
}

async function build() {
  const [{ descriptor }] = learningRegisteredProfiles(
    'twitter',
    'text',
    'awareness',
  );
  const accounts = table([
    {
      id: 'account',
      organizationId: 'org',
      isDeleted: false,
      brandId: 'brand',
      credentialId: 'credential',
      epoch: 1,
      revision: 0,
      evidenceRevision: 0,
      mode: 'live',
      failureReason: null,
      activeConfigVersion: 'config',
      activePolicyId: null,
      pinnedReleaseId: null,
      approvedArmIds: ['baseline-v1', 'question-example-v1'],
    },
  ]);
  const policies = table([
    {
      id: 'policy',
      organizationId: 'org',
      isDeleted: false,
      brandId: 'brand',
      credentialId: 'credential',
      scopeKey: 'cell',
      synthetic: false,
      state: 'shadow',
      epoch: 1,
      version: 1,
      configVersion: 'config',
      featureSchema: descriptor.featureSchema,
      evidenceManifestHash: 'evidence',
      cellDescriptor: descriptor,
      descriptorHash: learningHash(learningDescriptorTuple(descriptor)),
    },
    {
      id: 'foreign-policy',
      organizationId: 'other-org',
      isDeleted: false,
      brandId: 'brand',
      credentialId: 'credential',
      scopeKey: 'cell',
      synthetic: false,
      state: 'shadow',
      epoch: 1,
      version: 1,
      configVersion: 'config',
      featureSchema: descriptor.featureSchema,
      evidenceManifestHash: 'evidence',
      cellDescriptor: descriptor,
      descriptorHash: learningHash(learningDescriptorTuple(descriptor)),
    },
  ]);
  const experimentRows = table([], () => ({ sealedAt: null, revision: 0 }));
  const enrollments = table([], () => ({ withdrawnAt: null }));
  const experiments = {
    ...experimentRows,
    findMany: async (args: {
      where: Where;
      orderBy?:
        | Record<string, 'asc' | 'desc'>
        | Array<Record<string, 'asc' | 'desc'>>;
      take?: number;
      include?: { enrollments: { where: Where; take?: number } };
    }) => {
      const found = await experimentRows.findMany(args);
      const wanted = args.include?.enrollments;
      return found.map((row) => ({
        ...row,
        ...(wanted
          ? {
              enrollments: enrollments.rows
                .filter(
                  (entry) =>
                    entry.experimentId === row.id &&
                    matches(entry, wanted.where),
                )
                .slice(0, wanted.take),
            }
          : {}),
      }));
    },
  };
  const events = table([]);
  const operations = table([]);
  const tx = {
    $queryRaw: async () => [],
    member: table(memberRows()),
    contentLearningAccount: accounts,
    contentLearningPolicyVersion: policies,
    contentLearningExperiment: experiments,
    contentLearningEnrollment: enrollments,
    contentLearningExperimentEvent: events,
    contentLearningOperation: operations,
  };
  const prisma = {
    ...tx,
    $transaction: async (run: (client: typeof tx) => Promise<unknown>) =>
      run(tx),
  };
  const links: Array<[string, string]> = [];
  const dependencies = {
    valid: vi.fn().mockResolvedValue(true),
    resolve: async (kind: string, id: string) => ({
      kind,
      id,
      organizationId: 'org',
      version: 'v',
    }),
    link: async (
      _tx: unknown,
      source: { kind: string; id: string },
      target: { kind: string; id: string },
    ) => {
      links.push([
        `${source.kind}:${source.id}`,
        `${target.kind}:${target.id}`,
      ]);
    },
  };
  const operationService = new LearningOperationService(
    prisma as unknown as PrismaService,
  );
  const service = new LearningPilotEnrollmentService(
    prisma as unknown as PrismaService,
    operationService,
    dependencies as never,
  );
  return {
    service,
    accounts,
    experiments,
    enrollments,
    events,
    operations,
    links,
    dependencies,
    tx,
  };
}

let requestSequence = 0;
function requestId() {
  requestSequence += 1;
  return `00000000-0000-4000-8000-${String(requestSequence).padStart(12, '0')}`;
}
function window(startInDays = 1, lengthInDays = 14) {
  return {
    startAt: new Date(NOW.getTime() + startInDays * DAY).toISOString(),
    endAt: new Date(
      NOW.getTime() + (startInDays + lengthInDays) * DAY,
    ).toISOString(),
  };
}
function preregistration(overrides: Record<string, unknown> = {}) {
  return {
    cellKey: 'cell',
    candidateId: 'policy',
    controlId: 'baseline-v1',
    approvedArmIds: ['baseline-v1', 'question-example-v1'],
    requestId: requestId(),
    ...window(),
    ...overrides,
  };
}

describe('LearningPilotEnrollmentService', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('preregister', () => {
    it('freezes a pilot whose seed is committed and never stored in the clear', async () => {
      const w = await build();
      const receipt = await w.service.preregister(
        SUPERADMIN,
        preregistration(),
      );

      expect(receipt.status).toBe('completed');
      expect(w.experiments.rows).toHaveLength(1);
      const [experiment] = w.experiments.rows;
      expect(experiment.status).toBe(ExperimentStatus.PREREGISTERED);
      expect(experiment.kind).toBe('private_pilot');
      expect(experiment.candidatePolicyId).toBe('policy');
      const spec = experiment.spec as Record<string, unknown>;
      const seed = String(experiment.encryptedSeed).replace(/^enc:/, '');
      expect(JSON.stringify(spec)).not.toContain(seed);
      expect(spec.seedCommitment).toMatch(/^[0-9a-f]{64}$/);
      expect(w.links).toEqual(
        expect.arrayContaining([
          ['policy:policy', 'experiment:row-1'],
          ['account:account', 'experiment:row-1'],
        ]),
      );
    });

    it('answers a repeated request key with the same receipt and one pilot', async () => {
      const w = await build();
      const input = preregistration();
      const first = await w.service.preregister(SUPERADMIN, input);
      const again = await w.service.preregister(SUPERADMIN, input);

      expect(again.id).toBe(first.id);
      expect(w.experiments.rows).toHaveLength(1);
    });

    it('refuses a request key reused for a different pilot', async () => {
      const w = await build();
      const input = preregistration();
      await w.service.preregister(SUPERADMIN, input);

      await expect(
        w.service.preregister(SUPERADMIN, {
          ...input,
          approvedArmIds: ['baseline-v1', 'proof-steps-v1'],
        }),
      ).rejects.toThrow('Request key payload conflict');
    });

    it('refuses a window that starts in the past', async () => {
      const w = await build();

      await expect(
        w.service.preregister(
          SUPERADMIN,
          preregistration({
            startAt: new Date(NOW.getTime() - DAY).toISOString(),
          }),
        ),
      ).rejects.toThrow('before it starts');
      expect(w.experiments.rows).toHaveLength(0);
    });

    it('replays a committed preregistration after the pilot has started', async () => {
      const w = await build();
      const input = preregistration();
      const first = await w.service.preregister(SUPERADMIN, input);
      vi.setSystemTime(new Date(NOW.getTime() + 2 * DAY));

      const again = await w.service.preregister(SUPERADMIN, input);

      expect(again.id).toBe(first.id);
      expect(w.experiments.rows).toHaveLength(1);
    });

    it('still refuses a new request for a window that has already started', async () => {
      const w = await build();
      const input = preregistration();
      await w.service.preregister(SUPERADMIN, input);
      vi.setSystemTime(new Date(NOW.getTime() + 2 * DAY));

      await expect(
        w.service.preregister(SUPERADMIN, {
          ...input,
          ...window(0.2, 0.7),
          requestId: requestId(),
        }),
      ).rejects.toThrow('before it starts');
      expect(w.experiments.rows).toHaveLength(1);
    });

    it('refuses a control other than the built-in baseline', async () => {
      const w = await build();

      await expect(
        w.service.preregister(
          SUPERADMIN,
          preregistration({ controlId: 'proof-steps-v1' }),
        ),
      ).rejects.toThrow('built-in baseline control');
    });

    it('refuses a window that overlaps another open pilot in the same cell', async () => {
      const w = await build();
      await w.service.preregister(SUPERADMIN, preregistration());

      await expect(
        w.service.preregister(
          SUPERADMIN,
          preregistration({ ...window(7, 14) }),
        ),
      ).rejects.toThrow('Another pilot already covers this cell');
      expect(w.experiments.rows).toHaveLength(1);
    });

    it('allows a pilot that starts after the earlier one ends', async () => {
      const w = await build();
      await w.service.preregister(SUPERADMIN, preregistration());

      await w.service.preregister(
        SUPERADMIN,
        preregistration({ ...window(15, 14) }),
      );

      expect(w.experiments.rows).toHaveLength(2);
    });

    it('never reads a candidate policy of another organization', async () => {
      const w = await build();

      await expect(
        w.service.preregister(
          SUPERADMIN,
          preregistration({ candidateId: 'foreign-policy' }),
        ),
      ).rejects.toThrow('Candidate policy not found');
      expect(w.experiments.rows).toHaveLength(0);
    });

    it('refuses a candidate from an earlier epoch of the account', async () => {
      const w = await build();
      w.accounts.rows[0].epoch = 2;

      await expect(
        w.service.preregister(SUPERADMIN, preregistration()),
      ).rejects.toThrow('not in the account’s current epoch');
    });

    it('refuses a candidate whose evidence is no longer valid', async () => {
      const w = await build();
      w.dependencies.valid.mockResolvedValue(false);

      await expect(
        w.service.preregister(SUPERADMIN, preregistration()),
      ).rejects.toThrow('evidence is no longer valid');
    });
  });

  describe('enroll', () => {
    async function preregistered() {
      const w = await build();
      await w.service.preregister(SUPERADMIN, preregistration());
      return { ...w, experimentId: w.experiments.rows[0].id };
    }
    function enrollment(overrides: Record<string, unknown> = {}) {
      return {
        noticeVersion: 'pilot-notice-1',
        expectedRevision: 0,
        requestId: requestId(),
        ...overrides,
      };
    }

    it('records consent and the cohort draw, then seals the pilot', async () => {
      const w = await preregistered();

      const receipt = await w.service.enroll(
        OWNER,
        'credential',
        w.experimentId,
        enrollment(),
      );

      expect(receipt.status).toBe('completed');
      expect(w.enrollments.rows).toHaveLength(1);
      const [row] = w.enrollments.rows;
      expect(row.ownerOperationId).toBe(
        (receipt as unknown as { id: string }).id,
      );
      expect(row.consentNoticeVersion).toBe('pilot-notice-1');
      expect(row.included).toBe(true);
      expect(row.cohortHash).toMatch(/^[0-9a-f]{64}$/);
      expect(w.experiments.rows[0].status).toBe(ExperimentStatus.SEALED);
      expect(w.experiments.rows[0].sealedAt).toEqual(NOW);
      expect(w.accounts.rows[0].revision).toBe(1);
    });

    it('lets only the owner enroll', async () => {
      const w = await preregistered();

      await expect(
        w.service.enroll(ADMIN, 'credential', w.experimentId, enrollment()),
      ).rejects.toThrow('required role');
      expect(w.enrollments.rows).toHaveLength(0);
      expect(w.experiments.rows[0].status).toBe(ExperimentStatus.PREREGISTERED);
    });

    it('refuses a stale account revision before writing anything', async () => {
      const w = await preregistered();

      await expect(
        w.service.enroll(
          OWNER,
          'credential',
          w.experimentId,
          enrollment({ expectedRevision: 5 }),
        ),
      ).rejects.toMatchObject({
        response: { reason: 'revision_conflict', currentRevision: 0 },
      });
      expect(w.enrollments.rows).toHaveLength(0);
    });

    it('answers a repeated request key with the same receipt and one enrollment', async () => {
      const w = await preregistered();
      const input = enrollment();

      const first = await w.service.enroll(
        OWNER,
        'credential',
        w.experimentId,
        input,
      );
      const again = await w.service.enroll(
        OWNER,
        'credential',
        w.experimentId,
        input,
      );

      expect(again.id).toBe(first.id);
      expect(w.enrollments.rows).toHaveLength(1);
    });

    it('refuses a second enrollment in a pilot that is already sealed', async () => {
      const w = await preregistered();
      await w.service.enroll(OWNER, 'credential', w.experimentId, enrollment());

      await expect(
        w.service.enroll(
          OWNER,
          'credential',
          w.experimentId,
          enrollment({ expectedRevision: 1 }),
        ),
      ).rejects.toThrow('not open for enrollment');
      expect(w.enrollments.rows).toHaveLength(1);
    });

    it('refuses an account whose learning is disabled', async () => {
      const w = await preregistered();
      w.accounts.rows[0].mode = 'disabled';

      await expect(
        w.service.enroll(OWNER, 'credential', w.experimentId, enrollment()),
      ).rejects.toThrow('enabled and healthy');
    });

    it('refuses once the pilot window has ended', async () => {
      const w = await preregistered();
      vi.setSystemTime(new Date(NOW.getTime() + 30 * DAY));

      await expect(
        w.service.enroll(OWNER, 'credential', w.experimentId, enrollment()),
      ).rejects.toThrow('window has ended');
    });

    it('refuses a pilot whose candidate policy predates an account reset', async () => {
      const w = await preregistered();
      w.accounts.rows[0].epoch = 2;

      await expect(
        w.service.enroll(OWNER, 'credential', w.experimentId, enrollment()),
      ).rejects.toThrow('not in the account’s current epoch');
      expect(w.enrollments.rows).toHaveLength(0);
      expect(w.experiments.rows[0].status).toBe(ExperimentStatus.PREREGISTERED);
    });

    it('refuses a pilot whose frozen spec was altered', async () => {
      const w = await preregistered();
      w.experiments.rows[0].specHash = 'tampered';

      await expect(
        w.service.enroll(OWNER, 'credential', w.experimentId, enrollment()),
      ).rejects.toThrow('no longer valid');
    });

    it('refuses a pilot whose seed no longer matches its commitment', async () => {
      const w = await preregistered();
      w.experiments.rows[0].encryptedSeed = `enc:${'0'.repeat(64)}`;

      await expect(
        w.service.enroll(OWNER, 'credential', w.experimentId, enrollment()),
      ).rejects.toThrow('seed commitment is unverifiable');
    });

    it('does not find a pilot of another account', async () => {
      const w = await preregistered();

      await expect(
        w.service.enroll(
          OWNER,
          'other-credential',
          w.experimentId,
          enrollment(),
        ),
      ).rejects.toThrow();
      expect(w.enrollments.rows).toHaveLength(0);
    });
  });

  describe('withdraw and cancel', () => {
    async function enrolled() {
      const w = await build();
      await w.service.preregister(SUPERADMIN, preregistration());
      const experimentId = w.experiments.rows[0].id;
      await w.service.enroll(OWNER, 'credential', experimentId, {
        noticeVersion: 'pilot-notice-1',
        expectedRevision: 0,
        requestId: requestId(),
      });
      return { ...w, experimentId };
    }
    function stop(overrides: Record<string, unknown> = {}) {
      return {
        expectedRevision: 1,
        reason: 'changed my mind',
        requestId: requestId(),
        ...overrides,
      };
    }

    it('withdraws the enrollment and records a withdrawal event', async () => {
      const w = await enrolled();

      await w.service.withdraw(ADMIN, 'credential', w.experimentId, stop());

      expect(w.enrollments.rows[0].withdrawnAt).toEqual(NOW);
      expect(w.events.rows).toHaveLength(1);
      expect(w.events.rows[0]).toMatchObject({
        kind: 'withdrawal',
        eventKey: 'withdrawal:row-1',
        enrollmentId: 'row-1',
      });
    });

    it('answers a repeated withdrawal with the same receipt and one event', async () => {
      const w = await enrolled();
      const input = stop();

      const first = await w.service.withdraw(
        ADMIN,
        'credential',
        w.experimentId,
        input,
      );
      const again = await w.service.withdraw(
        ADMIN,
        'credential',
        w.experimentId,
        input,
      );

      expect(again.id).toBe(first.id);
      expect(w.events.rows).toHaveLength(1);
    });

    it('has nothing to withdraw from a second, differently keyed request', async () => {
      const w = await enrolled();
      await w.service.withdraw(ADMIN, 'credential', w.experimentId, stop());

      await expect(
        w.service.withdraw(
          ADMIN,
          'credential',
          w.experimentId,
          stop({ expectedRevision: 2 }),
        ),
      ).rejects.toThrow('No active enrollment');
    });

    it('lets a member who is not an owner or admin do nothing', async () => {
      const w = await enrolled();

      await expect(
        w.service.withdraw(
          { organizationId: 'org', actorId: 'viewer' },
          'credential',
          w.experimentId,
          stop(),
        ),
      ).rejects.toThrow('required role');
      expect(w.enrollments.rows[0].withdrawnAt ?? null).toBeNull();
    });

    it('cancels a pilot at its expected revision', async () => {
      const w = await enrolled();

      await w.service.cancel(SUPERADMIN, w.experimentId, stop());

      expect(w.experiments.rows[0].status).toBe(ExperimentStatus.CANCELLED);
      expect(w.experiments.rows[0].revision).toBe(2);
    });

    it('refuses to cancel at a stale revision', async () => {
      const w = await enrolled();

      await expect(
        w.service.cancel(
          SUPERADMIN,
          w.experimentId,
          stop({ expectedRevision: 0 }),
        ),
      ).rejects.toMatchObject({
        response: { reason: 'revision_conflict', currentRevision: 1 },
      });
      expect(w.experiments.rows[0].status).toBe(ExperimentStatus.SEALED);
    });

    it('refuses to cancel a pilot that already ended', async () => {
      const w = await enrolled();
      await w.service.cancel(SUPERADMIN, w.experimentId, stop());

      await expect(
        w.service.cancel(
          SUPERADMIN,
          w.experimentId,
          stop({ expectedRevision: 2 }),
        ),
      ).rejects.toThrow('already ended');
    });

    it('lets a cancelled pilot’s cell host a new pilot', async () => {
      const w = await enrolled();
      await w.service.cancel(SUPERADMIN, w.experimentId, stop());

      await w.service.preregister(SUPERADMIN, preregistration());

      expect(w.experiments.rows).toHaveLength(2);
    });
  });

  describe('list', () => {
    it('shows the pilot and the account’s enrollment, never the seed or operator', async () => {
      const w = await build();
      await w.service.preregister(SUPERADMIN, preregistration());
      const experimentId = w.experiments.rows[0].id;
      await w.service.enroll(OWNER, 'credential', experimentId, {
        noticeVersion: 'pilot-notice-1',
        expectedRevision: 0,
        requestId: requestId(),
      });

      const [pilot] = await (
        w.service as unknown as {
          list: (
            organizationId: string,
            credentialId: string,
          ) => Promise<Array<Record<string, unknown>>>;
        }
      ).list('org', 'credential');

      expect(pilot).not.toHaveProperty('encryptedSeed');
      expect(pilot).not.toHaveProperty('actorUserId');
      expect(pilot.enrollment).toMatchObject({
        included: true,
        consentNoticeVersion: 'pilot-notice-1',
        withdrawnAt: null,
      });
    });
  });
});

describe('LearningPilotEnrollmentService.list', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps the pilot open now reachable behind fifty later ones', async () => {
    const w = await build();
    await w.service.preregister(SUPERADMIN, preregistration());
    const open = w.experiments.rows[0];
    for (let index = 0; index < 51; index++)
      w.experiments.rows.push({
        ...open,
        id: `future-${index}`,
        status: ExperimentStatus.PREREGISTERED,
        startAt: new Date(NOW.getTime() + (30 + index) * DAY),
        endAt: new Date(NOW.getTime() + (31 + index) * DAY),
      });

    const listed = await w.service.list('org', 'credential');

    expect(listed).toHaveLength(50);
    expect(listed[0].id).toBe(open.id);
  });

  it('shows the enrollment that sealed the pilot together with the sealed status', async () => {
    const w = await build();
    await w.service.preregister(SUPERADMIN, preregistration());
    await w.service.enroll(OWNER, 'credential', w.experiments.rows[0].id, {
      noticeVersion: 'pilot-notice-1',
      expectedRevision: 0,
      requestId: requestId(),
    });

    const [pilot] = await w.service.list('org', 'credential');

    expect(pilot.status).toBe(ExperimentStatus.SEALED);
    expect(pilot.enrollment).toMatchObject({ included: true });
  });
});

describe('withdrawLearningPilotEnrollmentsV1', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function twoAccounts() {
    const w = await build();
    for (const credentialId of ['credential', 'credential-2'])
      w.enrollments.rows.push({
        id: `enrollment-${credentialId}`,
        organizationId: 'org',
        isDeleted: false,
        brandId: 'brand',
        credentialId,
        experimentId: `experiment-${credentialId}`,
        accountEpoch: 1,
        consentNoticeVersion: 'pilot-notice-1',
        withdrawnAt: null,
      });
    return w;
  }

  it('ends only the named account’s open enrollments', async () => {
    const w = await twoAccounts();

    const ended = await withdrawLearningPilotEnrollmentsV1(
      w.tx as never,
      w.dependencies as never,
      {
        organizationId: 'org',
        credentialId: 'credential',
        actorUserId: 'owner',
        reason: 'account_disable',
        at: NOW,
      },
    );

    expect(ended).toEqual(['enrollment-credential']);
    expect(w.enrollments.rows.map((row) => row.withdrawnAt)).toEqual([
      NOW,
      null,
    ]);
    expect(w.events.rows).toHaveLength(1);
  });

  it('ends nothing in another organization', async () => {
    const w = await twoAccounts();

    const ended = await withdrawLearningPilotEnrollmentsV1(
      w.tx as never,
      w.dependencies as never,
      {
        organizationId: 'other-org',
        credentialId: 'credential',
        actorUserId: 'owner',
        reason: 'account_disable',
        at: NOW,
      },
    );

    expect(ended).toEqual([]);
    expect(w.enrollments.rows.every((row) => row.withdrawnAt === null)).toBe(
      true,
    );
  });
});
