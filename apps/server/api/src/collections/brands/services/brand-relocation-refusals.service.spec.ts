import { PlanLimitExceededException } from '@api/exceptions/business-logic.exception';
import type { Row } from '@api/shared/testing/in-memory-tables';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BRAND,
  createRelocationWorld,
  DEST,
  operator,
  person,
  SOURCE,
  SPARE_BRAND,
  USER,
} from './brand-relocation.world.testing';

vi.unmock('@genfeedai/prisma');
vi.mock(
  '@api/collections/workflows/services/workflow-scheduler.service',
  () => ({
    WorkflowSchedulerService: class WorkflowSchedulerService {},
  }),
);
const runtime = vi.hoisted(() => ({ cloud: false }));
vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => runtime.cloud,
}));

let h: ReturnType<typeof createRelocationWorld>;
beforeEach(() => {
  runtime.cloud = false;
  h = createRelocationWorld();
});

const STORED = [
  'brand',
  'workflow',
  'member',
  'persona',
  'personaGrant',
  'post',
  'brandRelocation',
  'contentLearningAccount',
];

/** Both the preview and the move refuse, and nothing is touched. */
async function expectRefused(
  message: RegExp | string,
  type = ConflictException,
  actor = operator,
) {
  const before = h.snapshot(...STORED);
  for (const ask of [() => h.preview(actor), () => h.move(actor)]) {
    const failure = await ask().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(type);
    expect((failure as Error).message).toMatch(message);
  }
  expect(h.snapshot(...STORED)).toEqual(before);
  expect(h.invalidated).toEqual([]);
  expect(h.events).toEqual([]);
}

const setRole = (member: string, roleId: string) => {
  h.row('member', member).roleId = roleId;
};

describe('who may move a brand', () => {
  it.each<[string, () => void]>([
    ['not in the destination', () => setRole('member-destination', 'user')],
    ['not in the source', () => setRole('member-source', 'user')],
    [
      'in neither organization',
      () => {
        h.row('member', 'member-source').isDeleted = true;
        h.row('member', 'member-destination').isDeleted = true;
      },
    ],
    [
      'deactivated in the destination',
      () => {
        h.row('member', 'member-destination').isActive = false;
      },
    ],
  ])('refuses someone who is an owner or admin %s', async (_case, arrange) => {
    arrange();

    await expectRefused(
      /owner or admin role in both/,
      ForbiddenException,
      person,
    );
  });

  it('allows an admin of one and an owner of the other', async () => {
    setRole('member-destination', 'admin');

    await expect(h.move(person)).resolves.toMatchObject({
      brand: { organizationId: DEST },
    });
  });

  it('reads the assigned role, not the stale copy on the member', async () => {
    for (const id of ['member-source', 'member-destination'])
      Object.assign(h.row('member', id), { roleId: 'user', roleKey: 'owner' });

    await expect(h.move(person)).rejects.toThrow(ForbiddenException);

    expect(h.transactionOptions).toEqual([]);
  });

  it('refuses a request without a user', async () => {
    await expect(h.move({ isSuperAdmin: false, userId: '' })).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('checks the memberships again inside the move, after the fence', async () => {
    h.database.beforeTransaction = () => {
      h.row('member', 'member-destination').isDeleted = true;
    };

    await expect(h.move(person)).rejects.toThrow(ForbiddenException);

    expect(h.row('brand', BRAND).organizationId).toBe(SOURCE);
    const fence = h.statements.findIndex((statement) =>
      statement.includes('pg_advisory_xact_lock'),
    );
    expect(h.statements.lastIndexOf('member.findFirst')).toBeGreaterThan(fence);
    expect(h.invalidated).toEqual([]);
  });

  it.each([
    ['no scopes', undefined],
    ['the read scope only', ['read']],
  ])('refuses an API key with %s', async (_case, scopes) => {
    for (const isSuperAdmin of [false, true]) {
      const key = { isApiKey: true, isSuperAdmin, scopes, userId: USER };
      await expect(h.move(key)).rejects.toThrow(/requires the admin scope/);
      await expect(h.preview(key)).rejects.toThrow(/requires the admin scope/);
    }
    expect(h.transactionOptions).toEqual([]);
    expect(h.row('brand', BRAND).organizationId).toBe(SOURCE);
  });

  it('lets an API key with the admin scope move as its issuer would', async () => {
    await expect(
      h.move({
        isApiKey: true,
        isSuperAdmin: false,
        scopes: ['admin'],
        userId: USER,
      }),
    ).resolves.toMatchObject({ brand: { organizationId: DEST } });
  });

  it('keeps a hosted destination within the brand limit staff set for it', async () => {
    runtime.cloud = true;
    h.seed('organizationSetting', {
      brandsLimit: 1,
      id: 'settings',
      organizationId: DEST,
    });
    h.seed('brand', { id: 'already-there', organizationId: DEST });

    await expect(h.move(person)).rejects.toThrow(PlanLimitExceededException);
    expect(h.row('brand', BRAND).organizationId).toBe(SOURCE);
    await expect(h.move(operator)).resolves.toBeDefined();
  });

  it('tells a stranger nothing about the history of the brand', async () => {
    h.seed('brandedGenerationReceipt', { id: 'receipt' });
    h.database.hasRetainedHistory = true;
    setRole('member-destination', 'user');

    await expect(h.preview(person)).rejects.toThrow(ForbiddenException);
    await expect(h.move(person)).rejects.toThrow(ForbiddenException);
  });
});

describe('where a brand can go', () => {
  it('refuses a destination that does not exist', async () => {
    h.row('organization', DEST).isDeleted = true;

    await expect(h.move()).rejects.toThrow(/Organization/);
    await expect(h.preview()).rejects.toThrow(/Organization/);
    expect(h.transactionOptions).toEqual([]);
  });

  it('refuses a brand that does not exist', async () => {
    h.row('brand', BRAND).isDeleted = true;

    await expect(h.move()).rejects.toThrow(/Brand/);
    await expect(h.preview()).rejects.toThrow(/Brand/);
  });

  it('needs a destination', async () => {
    await expect(
      h.service.relocateToOrganization(BRAND, {}, operator),
    ).rejects.toThrow('organizationId is required');
  });

  it("refuses to take an organization's only brand", async () => {
    h.row('brand', SPARE_BRAND).isDeleted = true;

    await expect(h.move()).rejects.toThrow(
      "Cannot move an organization's only brand to another organization.",
    );
    expect(h.transactionOptions).toEqual([]);
  });

  it('refuses when the other brand is deleted while the move waits', async () => {
    h.database.beforeTransaction = () => {
      h.row('brand', SPARE_BRAND).isDeleted = true;
    };

    await expect(h.move()).rejects.toThrow(/only brand/);

    expect(h.row('brand', BRAND).organizationId).toBe(SOURCE);
  });

  const moveAs = (slug: string, actor = operator) =>
    h.service.relocateToOrganization(
      BRAND,
      { organizationId: DEST, slug },
      actor,
    );

  it('authorizes before saying whether a handle is taken', async () => {
    setRole('member-destination', 'user');

    await expect(moveAs('spare', person)).rejects.toThrow(ForbiddenException);
  });

  it.each([
    ['another brand holds', 'spare', 'This handle is already taken.'],
    ['the app reserves', 'settings', 'reserved'],
  ])('refuses a handle %s', async (_case, slug, message) => {
    await expect(moveAs(slug)).rejects.toThrow(message);

    expect(h.transactionOptions).toEqual([]);
    expect(h.row('brand', BRAND)).toMatchObject({
      organizationId: SOURCE,
      slug: 'moving',
    });
  });

  it('refuses a handle that is taken while the move waits', async () => {
    h.database.beforeTransaction = () => {
      h.row('brand', SPARE_BRAND).slug = 'wanted';
    };

    await expect(moveAs('wanted')).rejects.toThrow('already taken');

    expect(h.row('brand', BRAND).organizationId).toBe(SOURCE);
  });
});

describe('history that stays with its organization', () => {
  const RECEIPTS = /saved generation history/;
  const KNOWLEDGE = /Knowledge history/;
  const AUDIT = /security audit history/;
  const CRUN = /retained Crun generation financial history/;
  const LEARNING = /saved learning or publication history/;

  const rows = (
    name: string,
    message: RegExp,
    entry: Row = {},
  ): Array<[string, RegExp, () => void]> =>
    [false, true].map((isDeleted) => [
      `${name}${isDeleted ? ', deleted' : ''}`,
      message,
      () => h.seed(name, { id: 'history', isDeleted, ...entry }),
    ]);
  const seedExecution = () => {
    h.seed('workflow', { id: 'workflow', isDeleted: true });
    h.seed('workflowExecution', {
      id: 'run',
      isDeleted: true,
      status: 'COMPLETED',
      workflowId: 'workflow',
    });
  };

  it.each<[string, RegExp, () => void]>([
    ...rows('brandedGenerationReceipt', RECEIPTS),
    ...rows('brandedGenerationReceiptEvent', RECEIPTS),
    ...rows('knowledgeSource', KNOWLEDGE),
    ...rows('knowledgeSpace', KNOWLEDGE),
    ...rows('agentPublishAudit', AUDIT),
    ...rows('agentUntrustedContentAudit', AUDIT),
    ...rows('crunGenerationTask', CRUN, { state: 'completed' }),
    [
      'a Crun task of one of its ingredients',
      CRUN,
      () => {
        h.seed('ingredient', { id: 'ingredient', isDeleted: true });
        h.seed('crunGenerationTask', {
          brandId: null,
          id: 'task',
          ingredientId: 'ingredient',
          state: 'running',
        });
      },
    ],
    [
      'an audit of one of its runs',
      AUDIT,
      () => {
        seedExecution();
        h.seed('agentPublishAudit', {
          brandId: null,
          id: 'audit',
          workflowExecutionId: 'run',
        });
      },
    ],
    [
      'an untrusted content audit of one of its runs',
      AUDIT,
      () => {
        seedExecution();
        h.seed('agentUntrustedContentAudit', {
          brandId: null,
          id: 'audit',
          workflowExecutionId: 'run',
        });
      },
    ],
    [
      'an audit of one of its post groups',
      AUDIT,
      () => {
        h.seed('postGroup', { id: 'group', isDeleted: true });
        h.seed('agentPublishAudit', {
          brandId: null,
          id: 'audit',
          postGroupId: 'group',
        });
      },
    ],
    ['a publish approval', LEARNING, () => h.seed('publishApproval', {})],
    [
      'a learning consent',
      LEARNING,
      () => h.seed('contentLearningConsent', {}),
    ],
    ['a learning reward', LEARNING, () => h.seed('contentLearningReward', {})],
    [
      'a learning account that has been used',
      LEARNING,
      () => h.seed('contentLearningAccount', { id: 'account', epoch: 1 }),
    ],
    [
      'a pinned learning preference',
      LEARNING,
      () =>
        h.seed('contentLearningBrandPreference', {
          pinnedReleaseId: 'release',
        }),
    ],
    [
      'learning history reached through its posts or channels',
      LEARNING,
      () => {
        h.database.hasRetainedHistory = true;
      },
    ],
  ])('refuses a brand with %s', async (_case, message, arrange) => {
    arrange();

    await expectRefused(message);
  });

  it.each([
    ['brandedGenerationReceipt', RECEIPTS],
    ['crunGenerationTask', CRUN],
    ['knowledgeSource', KNOWLEDGE],
  ])(
    'checks %s again inside the move, after a clean preview',
    async (name, message) => {
      await expect(h.preview()).resolves.toBeDefined();
      h.database.beforeTransaction = () => {
        h.seed(name, { id: 'arrived-since' });
      };

      await expect(h.move()).rejects.toThrow(message);

      expect(h.row('brand', BRAND).organizationId).toBe(SOURCE);
      expect(h.invalidated).toEqual([]);
    },
  );

  it('moves a learning account that was never used, and marks its evidence stale', async () => {
    h.seed('contentLearningAccount', {
      activeConfigVersion: 'rl-reward-v1-experimental',
      credentialId: 'credential',
      epoch: 0,
      evidenceRevision: 0,
      id: 'account',
      mode: 'shadow',
      revision: 0,
    });
    h.seed('contentLearningDependency', {
      derivedKind: 'post',
      derivedOrganizationId: SOURCE,
      id: 'edge',
      sourceId: BRAND,
      sourceKind: 'brand',
      sourceOrganizationId: SOURCE,
      valid: true,
    });

    await h.move();

    expect(h.row('contentLearningAccount', 'account')).toMatchObject({
      evidenceRevision: 1,
      organizationId: DEST,
    });
    expect(h.row('contentLearningDependency', 'edge').valid).toBe(false);
  });
});

describe('work in flight (#6689)', () => {
  const addRun = (status: string, entry: Row = {}) => {
    h.seed('workflow', { id: 'workflow' });
    h.seed('workflowExecution', {
      id: 'run',
      status,
      workflowId: 'workflow',
      ...entry,
    });
  };

  it.each<[string, RegExp, () => void]>([
    [
      'a running execution',
      /running or pending workflow executions/,
      () => addRun('RUNNING'),
    ],
    [
      'a pending execution',
      /running or pending workflow executions/,
      () => addRun('PENDING'),
    ],
    [
      'an unfinished node continuation',
      /running or pending workflow executions/,
      () => {
        addRun('COMPLETED');
        h.seed('workflowNodeContinuation', {
          executionId: 'run',
          id: 'continuation',
          status: 'WAITING',
        });
      },
    ],
    [
      'an open credit hold',
      /open credit holds/,
      () => {
        h.database.hasOpenHold = true;
      },
    ],
    [
      'an unresolved provider publish',
      /provider publish/,
      () => {
        h.seed('post', { id: 'post' });
        h.seed('postProviderPublishReceipt', {
          postId: 'post',
          status: 'uncertain',
        });
      },
    ],
    [
      'a Turbo run',
      /Turbo run in progress/,
      () => h.seed('turboRun', { status: 'PROCESSING' }),
    ],
    [
      'a planned breakout response',
      /breakout responses in progress/,
      () => h.seed('breakoutResponse', { state: 'planned' }),
    ],
    [
      'a reserved breakout output',
      /breakout responses in progress/,
      () => h.seed('breakoutResponseOutput', { state: 'reserved' }),
    ],
    [
      'an open live session',
      /open live session/,
      () => h.seed('liveSession', { status: 'OPEN' }),
    ],
    [
      'unfinished visual work',
      /unfinished visual work/,
      () => h.seed('visualRevision', { receipts: [], status: 'generating' }),
    ],
    [
      'execution read history',
      /execution authorization history/,
      () => {
        addRun('COMPLETED');
        h.seed('workflowExecutionReadScope', {
          executionId: 'run',
          id: 'scope',
        });
      },
    ],
    [
      'a read-scope brand dependency',
      /execution authorization history/,
      () => h.seed('workflowExecutionReadBrandDependency', { id: 'needs' }),
    ],
  ])('refuses a brand with %s', async (_case, message, arrange) => {
    h.seed('workflow', {
      id: 'scheduled',
      isScheduleEnabled: true,
      schedule: '0 9 * * *',
      scheduleInitiatingActor: { userId: 'someone' },
    });
    arrange();

    await expectRefused(message);
  });

  it('is not held back by settled work, or by another brand or organization', async () => {
    addRun('COMPLETED');
    h.seed('workflow', { brandId: SPARE_BRAND, id: 'spare-workflow' });
    h.seed('workflowExecution', {
      brandId: SPARE_BRAND,
      id: 'spare-run',
      status: 'RUNNING',
      workflowId: 'spare-workflow',
    });
    h.seed('workflowExecution', {
      id: 'deleted-run',
      isDeleted: true,
      status: 'RUNNING',
      workflowId: 'workflow',
    });
    h.seed('post', { id: 'post' });
    h.seed('postProviderPublishReceipt', {
      id: 'published',
      postId: 'post',
      status: 'published',
    });
    h.seed('turboRun', { status: 'COMPLETED' });
    h.seed('turboRun', { brandId: SPARE_BRAND, status: 'PROCESSING' });
    h.seed('liveSession', { status: 'ENDED' });
    h.seed('breakoutResponse', { state: 'detected' });
    h.seed('liveSession', { brandId: SPARE_BRAND, status: 'OPEN' });

    await expect(h.move()).resolves.toMatchObject({
      brand: { organizationId: DEST },
    });
  });
});

describe('an edit that keeps the organization', () => {
  const keep = (
    edit: Row,
    patch?: Parameters<typeof h.service.relocateToOrganization>[3],
  ) =>
    h.service.relocateToOrganization(
      BRAND,
      { organizationId: SOURCE, ...edit },
      person,
      patch,
    );
  const addHistory = () => {
    h.seed('brandedGenerationReceipt', { id: 'receipt' });
    h.seed('crunGenerationTask', { id: 'task' });
    h.database.hasRetainedHistory = true;
  };

  it('is an ordinary edit, whatever history the brand has', async () => {
    addHistory();

    await expect(keep({ label: 'Renamed' })).resolves.toMatchObject({
      brand: { label: 'Renamed', organizationId: SOURCE },
      summary: { workflowsMoved: 0 },
    });
    expect(h.row('brand', BRAND).label).toBe('Renamed');
    expect(h.transactionOptions).toEqual([]);
    await expect(
      h.service.previewRelocation(BRAND, SOURCE, operator),
    ).resolves.toBeDefined();
  });

  it('goes through the edit of the caller, without the organization', async () => {
    addHistory();
    const asked: unknown[] = [];

    await keep({ label: 'Renamed' }, async (updates) => {
      asked.push(updates);
      return { id: BRAND } as never;
    });

    expect(asked).toEqual([{ label: 'Renamed' }]);
    expect(h.row('brand', BRAND).label).toBeUndefined();
  });

  it('invalidates what was learned from a brand that is switched off', async () => {
    h.seed('contentLearningDependency', {
      derivedKind: 'post',
      derivedOrganizationId: SOURCE,
      id: 'edge',
      sourceId: BRAND,
      sourceKind: 'brand',
      sourceOrganizationId: SOURCE,
      valid: true,
    });

    await keep({ isActive: false });

    expect(h.row('brand', BRAND).isActive).toBe(false);
    expect(h.row('contentLearningDependency', 'edge').valid).toBe(false);
  });
});
