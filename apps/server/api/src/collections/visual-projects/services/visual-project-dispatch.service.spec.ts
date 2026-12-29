import {
  BRAND,
  createCreditsWorld,
  MEMBER,
  NOW,
  ORG,
} from '@api/collections/credits/services/credits.world.testing';
import { VisualProjectAuthorizationService } from '@api/collections/visual-projects/services/visual-project-authorization.service';
import { VisualProjectBillingService } from '@api/collections/visual-projects/services/visual-project-billing.service';
import { VisualProjectDispatchService } from '@api/collections/visual-projects/services/visual-project-dispatch.service';
import type { VisualProjectRendererClientService } from '@api/collections/visual-projects/services/visual-project-renderer-client.service';
import type { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import type { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import type { AgentChatModelRegistryService } from '@api/services/agent-orchestrator/agent-chat-model-registry.service';
import type { AgentModelAccessService } from '@api/services/agent-orchestrator/agent-model-access.service';
import type { LlmDispatcherService } from '@api/services/integrations/llm/llm-dispatcher.service';
import type { Row } from '@api/shared/testing/in-memory-tables';
import { VISUAL_CODE_LIMITS } from '@genfeedai/contracts/constants';
import type { IVisualCodeReceipt } from '@genfeedai/contracts/interfaces';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import type { VisualRevision } from '@genfeedai/prisma';

vi.unmock('@genfeedai/prisma');

const KEY = 'visual-code-revision-1';
const receipt = (
  kind: string,
  state: string,
  values: Partial<IVisualCodeReceipt> = {},
) => ({
  boundCredits: 0,
  credits: 0,
  id: kind,
  isResultApplied: state === 'confirmed',
  kind,
  operatorCredits: 0,
  state,
  ...values,
});
const quote = (maximumCredits: number) => ({
  ...receipt('quote', 'confirmed'),
  quote: { creditsPerSecond: 0.5, maximumCredits },
});

/** A queued revision of at most 6 credits, in an organization that has 100. */
function createWorld(values: Row = {}) {
  const credits = createCreditsWorld({
    relations: {
      member: {
        brands: {
          from: 'id',
          isMany: true,
          table: 'assignedBrand',
          to: 'memberId',
        },
        role: { from: 'roleId', table: 'role', to: 'id' },
      },
    },
  });
  credits.seed('role', { id: 'role-1', key: 'owner' });
  const member = credits.seed('member', {
    isActive: true,
    organizationId: ORG,
    roleId: 'role-1',
    userId: MEMBER,
  });
  const revision = credits.seed('visualRevision', {
    brandId: BRAND,
    cancelRequestedAt: null,
    consumedCredits: 0,
    diagnostics: [],
    id: 'revision-1',
    maximumCredits: 6,
    organizationId: ORG,
    projectId: 'project-1',
    receipts: [quote(6)],
    reservationId: null,
    status: 'queued',
    userId: MEMBER,
    workflowExecutionId: null,
    ...values,
  });
  const queue = {
    jobs: [] as unknown[],
    /** Runs on each job; throw to make the queue refuse it. */
    onAdd: (): void => undefined,
    /** What the queue says about a job that must not start any more. */
    withdrawal: 'removed',
    withdrawn: [] as string[],
  };
  const renderer = { recovered: null as Row | null };
  const billing = new VisualProjectBillingService(
    credits.prisma,
    credits.service,
    {} as unknown as AgentChatModelRegistryService,
    {} as unknown as AgentModelAccessService,
    {} as unknown as LlmDispatcherService,
    {
      recoverStopped: async () => renderer.recovered,
    } as unknown as VisualProjectRendererClientService,
  );
  const addExecution = (id = 'run-1') =>
    credits.seed('workflowExecution', {
      id,
      idempotencyKey: KEY,
      organizationId: ORG,
      userId: MEMBER,
    });
  const service = new VisualProjectDispatchService(
    credits.prisma,
    new VisualProjectAuthorizationService(credits.prisma),
    billing,
    {
      enqueueWorkflow: async (request: unknown, options: unknown) => {
        queue.onAdd();
        queue.jobs.push([request, options]);
        return { executionId: addExecution().id };
      },
    } as unknown as SystemWorkflowRunnerService,
    {
      withdrawUnstartedSystemWorkflowJob: async (id: string) => {
        queue.withdrawn.push(id);
        return queue.withdrawal;
      },
    } as unknown as WorkflowExecutionQueueService,
  );
  /** The revision as the caller read it before. */
  let seen: VisualRevision | undefined;
  const read = () =>
    seen ?? (structuredClone(revision) as unknown as VisualRevision);

  return {
    addExecution,
    /** Somebody works on the run, for another minute. */
    addOwner: (change: Row = {}) =>
      credits.seed('workflowNodeClaim', {
        executionId: 'run-1',
        leaseExpiresAt: new Date(NOW.getTime() + 60_000),
        organizationId: ORG,
        status: 'running',
        ...change,
      }),
    addReceipt: (...parts: Parameters<typeof receipt>) => {
      revision.receipts = [...(revision.receipts as Row[]), receipt(...parts)];
    },
    credits,
    dispatch: () =>
      service.dispatch(read(), SystemWorkflowDispatchClass.INTERACTIVE),
    /** Holds the credits, as dispatching did. */
    hold: async () => {
      revision.reservationId = await billing.reserve(read());
    },
    holds: () => credits.rows('creditReservation'),
    member,
    /** From here on the caller goes by what it has read now. */
    keepReading: () => {
      seen = read();
    },
    queue,
    receipts: () =>
      (revision.receipts as Row[]).map(({ kind, state }) => `${kind} ${state}`),
    reconcile: (assertOwnership = async () => {}) =>
      service.reconcileFailedExecution(read(), 'run-1', assertOwnership),
    renderer,
    revision,
    stop: (isCancelled = false) =>
      service.stopWithoutOwner(read(), isCancelled),
  };
}

/** Claims that do not mean somebody works on this run. */
const IDLE_CLAIMS: [string, Row][] = [
  ['ended', { leaseExpiresAt: NOW }],
  ['finished', { status: 'completed' }],
  ['is of another run', { executionId: 'run-2' }],
  ['is of another organization', { organizationId: 'org-2' }],
];

describe('VisualProjectDispatchService', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('dispatching', () => {
    it('holds the most it can cost and queues the work', async () => {
      const world = createWorld();

      await world.dispatch();

      const [hold] = world.holds();
      expect(hold).toMatchObject({
        actorUserId: MEMBER,
        amount: 6,
        brandId: BRAND,
        idempotencyKey: KEY,
        status: 'RESERVED',
      });
      expect(world.credits.wallet).toMatchObject({
        balance: 100,
        heldAmount: 6,
      });
      expect(world.revision).toMatchObject({
        reservationId: hold.id,
        status: 'queued',
        workflowExecutionId: 'run-1',
      });
      expect(world.receipts()).toEqual([
        'quote confirmed',
        'admission confirmed',
      ]);
      expect(world.queue.jobs).toEqual([
        [
          {
            actionType: 'visual-code.execute',
            canonicalId: 'visual-code.execute',
            idempotencyKey: KEY,
            inputValues: {
              job: {
                brandId: BRAND,
                organizationId: ORG,
                revisionId: 'revision-1',
                userId: MEMBER,
              },
            },
            organizationId: ORG,
            source: 'visual-code',
            userId: MEMBER,
          },
          { dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE },
        ],
      ]);
    });

    it('holds nothing for work that is free', async () => {
      const world = createWorld({ maximumCredits: 0, receipts: [quote(0)] });

      await world.dispatch();

      expect(world.holds()).toEqual([]);
      expect(world.queue.jobs).toHaveLength(1);
    });

    it('fails without a hold when the credits are missing', async () => {
      const world = createWorld({ maximumCredits: 101 });

      await expect(world.dispatch()).rejects.toThrow();

      expect(world.revision).toMatchObject({
        diagnostics: ['visual_dispatch_failed'],
        status: 'failed',
      });
      expect(world.holds()).toEqual([]);
      expect(world.queue.jobs).toEqual([]);
      expect(world.receipts()).toEqual([
        'quote confirmed',
        'admission confirmed',
        'settlement confirmed',
      ]);
    });

    it('gives the credits back when the work cannot be queued', async () => {
      const world = createWorld();
      world.queue.onAdd = () => {
        throw new Error('Queue is down');
      };

      await expect(world.dispatch()).rejects.toThrow('Queue is down');

      expect(world.revision.status).toBe('failed');
      expect(world.holds()).toMatchObject([{ status: 'RELEASED' }]);
      expect(world.credits.wallet).toMatchObject({
        balance: 100,
        heldAmount: 0,
      });
    });

    it('gives the credits back when nobody knows whether they were held', async () => {
      const world = createWorld();
      let isLost = false;
      world.credits.world.onQuery = (statement) => {
        if (statement !== 'creditReservation.create' || isLost) return;
        isLost = true;
        throw new Error('Connection lost');
      };

      await expect(world.dispatch()).rejects.toThrow('Connection lost');

      expect(world.revision.status).toBe('failed');
      expect(world.holds()).toMatchObject([{ status: 'RELEASED' }]);
      expect(world.credits.wallet).toMatchObject({ heldAmount: 0 });
    });

    it('queues nothing once it was cancelled while the credits were held', async () => {
      const world = createWorld();
      world.credits.world.onQuery = (statement) => {
        if (statement === 'creditReservation.create')
          world.revision.cancelRequestedAt = NOW;
      };

      await expect(world.dispatch()).rejects.toThrow(
        'visual_admission_cancelled',
      );

      expect(world.queue.jobs).toEqual([]);
      expect(world.revision).toMatchObject({
        diagnostics: ['visual_cancelled'],
        status: 'cancelled',
      });
      expect(world.holds()).toMatchObject([{ status: 'RELEASED' }]);
    });

    it.each<[string, Row, string]>([
      ['is finished', { status: 'completed' }, 'visual_admission_cancelled'],
      [
        'is cancelled',
        { cancelRequestedAt: NOW },
        'visual_admission_cancelled',
      ],
      [
        'was tried too often',
        {
          receipts: [
            quote(6),
            ...Array.from(
              { length: VISUAL_CODE_LIMITS.maxAdmissionAttempts },
              () => receipt('admission', 'confirmed'),
            ),
          ],
        },
        'visual_admission_attempt_limit',
      ],
    ])('is refused when the revision %s', async (_case, values, reason) => {
      const world = createWorld(values);
      const before = structuredClone(world.revision);

      await expect(world.dispatch()).rejects.toThrow(reason);

      expect(world.revision).toEqual(before);
      expect(world.holds()).toEqual([]);
    });

    it('adds its receipt to one written at the same time', async () => {
      const world = createWorld();
      let isWritten = false;
      world.credits.world.onQuery = (statement) => {
        if (statement !== 'visualRevision.updateMany' || isWritten) return;
        isWritten = true;
        world.addReceipt('authoring', 'confirmed');
      };

      await world.dispatch();

      expect(world.receipts()).toEqual([
        'quote confirmed',
        'authoring confirmed',
        'admission confirmed',
      ]);
    });
  });

  describe.each<[string, Row]>([
    ['was deleted', { isDeleted: true }],
    ['is of another organization', { organizationId: 'org-2' }],
    ['is of another brand', { brandId: 'brand-2' }],
  ])('a revision that %s by the time of the work', (_case, change) => {
    it.each<['dispatch' | 'reconcile' | 'stop']>([
      ['dispatch'],
      ['reconcile'],
      ['stop'],
    ])('is left alone (%s)', async (action) => {
      const world = createWorld();
      await world.hold();
      world.keepReading();
      Object.assign(world.revision, change);
      const before = structuredClone(world.revision);

      await expect(world[action]()).rejects.toThrow();

      expect(world.revision).toEqual(before);
      expect(world.holds()).toMatchObject([{ status: 'RESERVED' }]);
      expect(world.queue.jobs).toEqual([]);
    });
  });

  describe('stopping work nobody has started', () => {
    it.each([
      [true, 'cancelled', 'visual_cancelled'],
      [false, 'failed', 'visual_dispatch_failed'],
    ])(
      'takes it off the queue and frees the credits (cancelled: %s)',
      async (isCancelled, status, diagnostic) => {
        const world = createWorld();
        await world.dispatch();

        await world.stop(isCancelled);

        expect(world.queue.withdrawn).toEqual(['system-workflow-run-1']);
        expect(world.revision).toMatchObject({
          diagnostics: [diagnostic],
          status,
        });
        expect(world.credits.wallet).toMatchObject({
          balance: 100,
          heldAmount: 0,
        });
      },
    );

    it('leaves work alone that has started, or that somebody works on', async () => {
      const world = createWorld();
      await world.dispatch();

      world.queue.withdrawal = 'started';
      await world.stop(true);
      world.queue.withdrawal = 'removed';
      world.addOwner();
      await world.stop(true);

      expect(world.revision.status).toBe('queued');
      expect(world.holds()).toMatchObject([{ status: 'RESERVED' }]);
    });

    it.each(IDLE_CLAIMS)('goes on when a claim %s', async (_case, claim) => {
      const world = createWorld();
      await world.dispatch();
      world.addOwner(claim);

      await world.stop();

      expect(world.revision.status).toBe('failed');
    });

    it.each<[string, Row]>([
      ['another organization', { organizationId: 'org-2' }],
      ['another person', { userId: 'user-2' }],
    ])('withdraws no run of %s', async (_case, change) => {
      const world = createWorld();
      await world.hold();
      Object.assign(world.addExecution(), change);

      await world.stop();

      expect(world.queue.withdrawn).toEqual([]);
      expect(world.revision).toMatchObject({
        status: 'failed',
        workflowExecutionId: null,
      });
    });

    it('keeps a finished result', async () => {
      const world = createWorld({ diagnostics: ['done'], status: 'completed' });

      await world.stop(true);

      expect(world.revision).toMatchObject({
        diagnostics: ['done'],
        status: 'completed',
      });
    });

    it.each<[string, Row, string]>([
      [
        'its run is gone',
        { workflowExecutionId: 'run-0' },
        'visual_dispatch_state_unknown',
      ],
      [
        'it belongs to another run',
        { workflowExecutionId: 'run-0' },
        'visual_worker_binding_invalid',
      ],
    ])('asks for a repair when %s', async (_case, values, reason) => {
      const world = createWorld(values);
      await world.hold();
      if (reason === 'visual_worker_binding_invalid') world.addExecution();

      await expect(world.stop()).rejects.toThrow(reason);

      expect(world.revision).toMatchObject({
        diagnostics: ['visual_dispatch_recovery_required'],
        status: 'queued',
      });
      expect(world.holds()).toMatchObject([{ status: 'RESERVED' }]);
    });

    it('is not for someone who has lost access', async () => {
      const world = createWorld();
      world.member.isActive = false;

      await expect(world.stop()).rejects.toThrow('active membership');

      expect(world.revision).toMatchObject({
        diagnostics: [],
        status: 'queued',
      });
    });

    it('charges a render that ran, up to what was held', async () => {
      const world = createWorld();
      await world.hold();
      world.addReceipt('render', 'started', { boundCredits: 6 });
      world.renderer.recovered = { computeSeconds: 14 };

      await world.stop();

      expect(world.revision.receipts).toMatchObject([
        { kind: 'quote' },
        { credits: 6, kind: 'render', operatorCredits: 1, state: 'confirmed' },
        { kind: 'settlement' },
      ]);
      expect(world.credits.wallet).toMatchObject({
        balance: 94,
        heldAmount: 0,
      });
    });
  });

  describe('a run that failed', () => {
    it('frees credits that were not used, once', async () => {
      const world = createWorld();
      await world.hold();

      await world.reconcile();
      await world.reconcile();

      expect(world.revision).toMatchObject({
        consumedCredits: 0,
        diagnostics: ['visual_dispatch_failed'],
        status: 'failed',
        workflowExecutionId: 'run-1',
      });
      expect(world.receipts()).toEqual([
        'quote confirmed',
        'settlement confirmed',
      ]);
      expect(world.holds()).toMatchObject([{ status: 'RELEASED' }]);
      expect(world.credits.wallet).toMatchObject({
        balance: 100,
        heldAmount: 0,
      });
      expect(world.credits.rows('creditTransaction')).toEqual([]);
    });

    it('charges what was used, once, and keeps a finished result', async () => {
      const world = createWorld({ diagnostics: ['done'], status: 'completed' });
      await world.hold();
      world.addReceipt('authoring', 'confirmed', { credits: 2 });

      await world.reconcile();
      await world.reconcile();

      expect(world.revision).toMatchObject({
        consumedCredits: 2,
        diagnostics: ['done'],
        status: 'completed',
      });
      expect(world.holds()).toMatchObject([
        { settledAmount: 2, status: 'SETTLED' },
      ]);
      expect(world.credits.wallet).toMatchObject({
        balance: 98,
        heldAmount: 0,
      });
      expect(world.credits.rows('creditTransaction')).toHaveLength(1);
    });

    it('ends as cancelled when it was cancelled', async () => {
      const world = createWorld({ cancelRequestedAt: NOW });
      await world.hold();

      await world.reconcile();

      expect(world.revision).toMatchObject({
        diagnostics: ['visual_cancelled'],
        status: 'cancelled',
      });
      expect(world.credits.wallet).toMatchObject({ heldAmount: 0 });
    });

    it.each(IDLE_CLAIMS)('goes on when a claim %s', async (_case, claim) => {
      const world = createWorld();
      await world.hold();
      world.addOwner(claim);

      await world.reconcile();

      expect(world.revision.status).toBe('failed');
    });

    it.each(['started', 'indeterminate'])(
      'keeps the hold while a provider call is %s',
      async (state) => {
        const world = createWorld();
        await world.hold();
        world.addReceipt('authoring', state, { boundCredits: 3 });

        await expect(world.reconcile()).rejects.toThrow(
          'visual_dispatch_recovery_required',
        );

        expect(world.revision.status).toBe('queued');
        expect(world.holds()).toMatchObject([{ status: 'RESERVED' }]);
      },
    );

    it.each<[string, Row, boolean]>([
      ['another run', { workflowExecutionId: 'run-0' }, false],
      ['someone who still works on it', {}, true],
    ])('belongs to %s', async (_case, values, hasOwner) => {
      const world = createWorld(values);
      await world.hold();
      if (hasOwner) world.addOwner();
      const before = structuredClone(world.revision);

      await expect(world.reconcile()).rejects.toThrow(
        hasOwner
          ? 'visual_dispatch_owner_active'
          : 'visual_worker_binding_invalid',
      );

      expect(world.revision).toEqual(before);
      expect(world.holds()).toMatchObject([{ status: 'RESERVED' }]);
    });

    it('stops as soon as somebody else takes the run over', async () => {
      const world = createWorld();
      await world.hold();
      world.credits.world.onQuery = (statement) => {
        if (statement === 'visualRevision.updateMany') world.addOwner();
      };

      await expect(world.reconcile()).rejects.toThrow(
        'visual_dispatch_owner_active',
      );

      expect(world.revision.status).toBe('queued');
      expect(world.holds()).toMatchObject([{ status: 'RESERVED' }]);
    });

    it('does nothing for a caller that lost its lease', async () => {
      const world = createWorld();
      await world.hold();

      await expect(
        world.reconcile(async () => {
          throw new Error('Lease lost');
        }),
      ).rejects.toThrow('Lease lost');

      expect(world.revision.workflowExecutionId).toBeNull();
      expect(world.holds()).toMatchObject([{ status: 'RESERVED' }]);
    });

    it('does not end a revision that changed in the meantime', async () => {
      const world = createWorld();
      await world.hold();
      let writes = 0;
      world.credits.world.onQuery = (statement) => {
        // The first write ties the run to the revision, the second ends it.
        if (statement === 'visualRevision.updateMany' && ++writes === 2)
          world.addReceipt('authoring', 'started');
      };

      await expect(world.reconcile()).rejects.toThrow(
        'visual_dispatch_state_changed',
      );

      expect(world.revision.status).toBe('queued');
      expect(world.holds()).toMatchObject([{ status: 'RESERVED' }]);
    });
  });
});
