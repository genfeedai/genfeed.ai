import {
  createPublishApprovalsWorld,
  DUE,
  MEMBER,
  NOW,
  ORG,
  POST,
  type PublishApprovalsWorld,
} from '@api/collections/publish-approvals/services/publish-approvals.world.testing';
import { runWithActionOrigin } from '@api/index';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  ActionOrigin,
  CredentialPlatform,
  PublishApprovalPolicyId,
  PublishApprovalStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type {
  MediaAssessmentReason,
  MediaReadinessDiagnostic,
} from '@genfeedai/contracts/api-types/contracts';
import type {
  CreateCurrentPostPublishApprovalParams,
  IPublishApproval,
} from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';

vi.unmock('@genfeedai/prisma');

const {
  APPROVED,
  CANCELLED,
  EXECUTING,
  FAILED,
  INVALIDATED,
  PUBLISHED,
  QUEUED,
} = PublishApprovalStatus;
const CLAIMED = 'Publish approval is already claimed by another run.';
const NOT_QUEUED = 'Publish approval is not queued.';
const MINUTE = 60_000;
/** How long one run may hold an approval before another may take it. */
const LEASE = 15 * MINUTE;

describe('PublishApprovalsService', () => {
  let world: PublishApprovalsWorld;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    world = createPublishApprovalsWorld();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  type ApproveParams = Partial<
    CreateCurrentPostPublishApprovalParams<Prisma.TransactionClient>
  >;
  const approve = (params: ApproveParams = {}) =>
    world.service.createForCurrentPost({
      actorUserId: MEMBER,
      mode: 'scheduled',
      organizationId: ORG,
      postId: POST,
      ...params,
    });
  const queue = ({ id }: IPublishApproval) =>
    world.service.markQueued(id, ORG, MEMBER);
  const approveAndQueue = async () => queue(await approve());
  const claim = (approval: IPublishApproval, params: Row = {}) =>
    world.service.claimForExecution({
      approvalId: approval.id,
      operationId: approval.operationId,
      organizationId: ORG,
      postId: POST,
      versionPinId: approval.artifactVersionPinId,
      ...params,
    });
  /** An approval a run is publishing right now. */
  const start = async () => {
    const approval = await approveAndQueue();
    const { executionStartedAt } = await claim(approval);
    return { approval, executionStartedAt: String(executionStartedAt) };
  };
  const complete = (
    { approval, executionStartedAt }: Awaited<ReturnType<typeof start>>,
    params: Row = {},
  ) =>
    world.service.completeExecution({
      approvalId: approval.id,
      executionStartedAt,
      isSuccessful: true,
      operationId: approval.operationId,
      organizationId: ORG,
      versionPinId: approval.artifactVersionPinId,
      ...params,
    });
  const approvals = () => world.rows('publishApproval');
  const statuses = () => approvals().map(({ status }) => status);
  /** The status changes of an approval, as `from > to`. */
  const history = (index = 0) =>
    (approvals()[index].statusTransitions as Row[]).map(
      ({ from, to }) => `${from ?? 'new'} > ${to}`,
    );
  const pass = (milliseconds: number) =>
    vi.setSystemTime(new Date(Date.now() + milliseconds));
  /** Runs once, just before the given query: what another run does then. */
  const meanwhile = (statement: string, act: (args: Row) => void) => {
    world.world.onQuery = (current, args) => {
      if (current !== statement) return;
      world.world.onQuery = () => {};
      act(args);
    };
  };
  const inTransaction = <Result>(
    work: (transaction: Prisma.TransactionClient) => Promise<Result>,
  ): Promise<Result> => {
    // The open transaction holds the last connection.
    world.world.isPoolFull = true;
    return world.prisma.$transaction(work).finally(() => {
      world.world.isPoolFull = false;
    });
  };
  const expectNoApproval = () =>
    expect(world.post).toMatchObject({
      publishApprovalId: null,
      reviewDecision: null,
      reviewVersionPinId: null,
    });

  describe('approving a post', () => {
    it('ties the approval to the version, channel, date, member and rules', async () => {
      const approval = await runWithActionOrigin(
        { actorUserId: MEMBER, apiKeyId: 'key-1', origin: ActionOrigin.MCP },
        () =>
          approve({
            contextVersion: 4,
            provenance: { origin: ActionOrigin.UI, surface: 'review-queue' },
          }),
      );

      const [pin] = world.rows('contentVersionPin');
      expect(pin).toMatchObject({ organizationId: ORG, recordId: POST });
      expect(approval).toMatchObject({
        actorUserId: MEMBER,
        artifactVersionPinId: pin.id,
        brandId: 'brand-1',
        contextVersion: 4,
        destinations: [
          {
            credentialId: 'credential-1',
            platform: CredentialPlatform.TWITTER,
          },
        ],
        organizationId: ORG,
        policy: { id: PublishApprovalPolicyId.VERSION_BOUND_V1, version: 1 },
        postId: POST,
        // Where it came from is what the server saw, not what the caller says.
        provenance: {
          actorUserId: MEMBER,
          apiKeyId: 'key-1',
          origin: ActionOrigin.MCP,
          surface: 'review-queue',
        },
        scheduleIntent: {
          kind: 'scheduled',
          scheduledAt: DUE.toISOString(),
          timezone: 'UTC',
        },
        status: APPROVED,
      });
      expect(world.service.toPublicInterface(approvals()[0])).toEqual(approval);
      expect(history()).toEqual(['new > approved']);
      expect(world.post).toMatchObject({
        publishApprovalId: approval.id,
        reviewDecision: 'APPROVED',
        reviewVersionPinId: pin.id,
        reviewedAt: NOW,
      });
      expect(world.events).toEqual([
        {
          action: 'approve',
          integrity: 'matched',
          organizationId: ORG,
          origin: ActionOrigin.MCP,
          outcome: 'success',
          telemetryQueryVersion: 1,
        },
      ]);
    });

    it('gives the same approval when nothing changed', async () => {
      const first = await approve();
      const second = await approve();

      expect(second).toEqual(first);
      expect(approvals()).toHaveLength(1);
      expect(world.post.publishApprovalId).toBe(first.id);
    });

    it.each<[string, () => void, ApproveParams]>([
      [
        'the text',
        () => {
          world.post.description = 'New text';
        },
        {},
      ],
      [
        'the date',
        () => {
          world.post.scheduledDate = new Date('2026-07-15T10:00:00.000Z');
        },
        {},
      ],
      [
        'the timezone',
        () => {
          world.post.timezone = 'Europe/Malta';
        },
        {},
      ],
      ['the way it goes out', () => {}, { mode: 'immediate' }],
      [
        'the member',
        () => {
          world.seed('member', {
            ...world.rows('member')[0],
            id: 'member-2',
            userId: 'user-2',
          });
          world.seed('memberBrand', {
            ...world.rows('memberBrand')[0],
            memberId: 'member-2',
          });
        },
        { actorUserId: 'user-2' },
      ],
    ])(
      'replaces the approval when %s changed',
      async (_name, change, params) => {
        const first = await approve();
        change();

        const second = await approve(params);

        expect(second.operationId).not.toBe(first.operationId);
        expect(statuses()).toEqual([INVALIDATED, APPROVED]);
        expect(approvals()[0]).toMatchObject({
          invalidatedAt: NOW,
          invalidationReason: 'A different publish scope was approved.',
        });
        expect(history()).toEqual(['new > approved', 'approved > invalidated']);
        expect(world.post.publishApprovalId).toBe(second.id);
      },
    );

    it('does not replace an approval that is being published', async () => {
      const { approval } = await start();
      world.post.description = 'New text';

      await expect(approve()).rejects.toThrow(
        'while provider execution is in flight',
      );
      expect(statuses()).toEqual([EXECUTING]);
      expect(world.post.publishApprovalId).toBe(approval.id);
    });

    it('takes the approval a request at the same time stored first', async () => {
      meanwhile('publishApproval.create', ({ data }) => {
        world.seed('publishApproval', { ...(data as Row), id: 'winner' });
      });

      const approval = await approve();

      expect(approval.id).toBe('winner');
      expect(approvals()).toHaveLength(1);
      expect(world.post.publishApprovalId).toBe('winner');
    });

    it('answers a storage error as it is and stores nothing', async () => {
      const error = new Error('Connection lost');
      meanwhile('post.update', () => {
        throw error;
      });

      await expect(approve()).rejects.toBe(error);
      expect(approvals()).toEqual([]);
      expect(world.post.publishApprovalId).toBeUndefined();
    });

    describe('of a version that was approved before', () => {
      const ORIGINAL = 'Launch note';
      const say = (text: string) => {
        world.post.description = text;
      };
      /** The first version was approved and queued, then replaced. */
      const approveAndReplace = async () => {
        const first = await approveAndQueue();
        await world.service.markEnqueueFailed(first.id, ORG, 'Queue is down');
        say('New text');
        pass(60_000);
        const second = await approve();
        say(ORIGINAL);
        pass(60_000);
        return { first, second };
      };

      it('approves it again, as a new approval', async () => {
        const { first } = await approveAndReplace();
        approvals()[0].executedAt = new Date();

        const again = await approve({ provenance: { surface: 'again' } });

        expect(again).toMatchObject({
          artifactVersionPinId: first.artifactVersionPinId,
          createdAt: new Date().toISOString(),
          id: first.id,
          provenance: { surface: 'again' },
          status: APPROVED,
        });
        expect(statuses()).toEqual([APPROVED, INVALIDATED]);
        expect(approvals()[0]).toMatchObject({
          executedAt: null,
          invalidatedAt: null,
          invalidationReason: null,
          lastError: null,
        });
        expect(history()).toEqual([
          'new > approved',
          'approved > queued',
          'queued > failed',
          'failed > invalidated',
          'invalidated > approved',
        ]);
        expect(world.post).toMatchObject({
          publishApprovalId: first.id,
          reviewDecision: 'APPROVED',
          reviewVersionPinId: first.artifactVersionPinId,
          reviewedAt: new Date(),
        });
      });

      it('publishes under a new operation, not the one queued before', async () => {
        const { first } = await approveAndReplace();
        const again = await approve();
        await queue(again);

        await expect(claim(first)).rejects.toThrow('identity is stale');
        expect(statuses()).toEqual([QUEUED, INVALIDATED]);

        await claim(again);
        expect(statuses()).toEqual([EXECUTING, INVALIDATED]);
      });

      it('approves it again after an edit dropped the approval but changed nothing', async () => {
        const first = await approve();
        await world.service.invalidatePost(ORG, POST, 'Edited', MEMBER);

        const again = await approve();

        expect(again.id).toBe(first.id);
        expect(again.operationId).not.toBe(first.operationId);
        expect(statuses()).toEqual([APPROVED]);
        expect(world.post.publishApprovalId).toBe(first.id);
      });

      it('names the member of the latest approval', async () => {
        await approveAndReplace();
        approvals()[1].actorUserId = 'user-2';
        expect(await world.service.readApproverId(ORG, POST)).toBe('user-2');

        await approve();

        expect(await world.service.readApproverId(ORG, POST)).toBe(MEMBER);
      });

      it('is refused when its media are no longer accepted', async () => {
        await approveAndReplace();
        world.world.diagnostics = [
          {
            code: 'media_too_large',
            message: 'Too large.',
            severity: 'error',
          } as unknown as (typeof world.world.diagnostics)[number],
        ];

        await expect(approve()).rejects.toThrow();
        expect(statuses()).toEqual([INVALIDATED, APPROVED]);
      });

      it('is refused while the version after it is being published', async () => {
        const { second } = await approveAndReplace();
        say('New text');
        await claim(await queue(second));
        say(ORIGINAL);

        await expect(approve()).rejects.toThrow(
          'while provider execution is in flight',
        );
        expect(statuses()).toEqual([INVALIDATED, EXECUTING]);
      });

      it('is refused when a person cancelled its approval', async () => {
        await approve();
        approvals()[0].status = CANCELLED;

        await expect(approve()).rejects.toThrow(
          'no longer eligible for activation',
        );
        expect(statuses()).toEqual([CANCELLED]);
      });

      it.each(['publishApproval.findMany', 'publishApproval.update'])(
        'takes the approval another request renewed just before %s',
        async (statement) => {
          const first = await approve();
          await world.service.invalidatePost(ORG, POST, 'Edited', MEMBER);
          meanwhile(statement, () => {
            Object.assign(approvals()[0], {
              operationId: 'operation-of-the-other',
              status: APPROVED,
            });
          });

          const again = await approve();

          expect(again).toMatchObject({
            id: first.id,
            operationId: 'operation-of-the-other',
          });
          expect(statuses()).toEqual([APPROVED]);
          expect(world.post.publishApprovalId).toBe(first.id);
        },
      );

      it('changes nothing when the post cannot be saved', async () => {
        await approveAndReplace();
        const before = structuredClone(approvals());
        const error = new Error('Connection lost');
        meanwhile('post.update', () => {
          throw error;
        });

        await expect(approve()).rejects.toBe(error);
        expect(approvals()).toEqual(before);
      });
    });

    it('is refused when the approval ends just before the post takes it', async () => {
      await approve();
      meanwhile('post.updateMany', () => {
        approvals()[0].status = INVALIDATED;
      });

      await expect(approve()).rejects.toThrow(
        'no longer eligible for activation',
      );
    });

    it('is refused for an older version of the plan', async () => {
      await expect(approve({ contextVersion: 3 })).rejects.toThrow(
        'context version is stale',
      );
      expect(approvals()).toEqual([]);
    });

    it('is undone with the transaction it is part of', async () => {
      await expect(
        inTransaction(async (transaction) => {
          await approve({ transaction });
          throw new Error('Stopped');
        }),
      ).rejects.toThrow('Stopped');

      expect(approvals()).toEqual([]);
      expect(world.rows('contentVersionPin')).toEqual([]);
      expect(world.post.publishApprovalId).toBeUndefined();
    });

    it.each([{ organizationId: 'org-2' }, { postId: 'no-post' }])(
      'finds no post for %j',
      async (params) => {
        await expect(approve(params)).rejects.toMatchObject({ status: 404 });
      },
    );
  });

  describe('the media of an approved post', () => {
    const diagnostic = (
      severity: 'error' | 'warning',
    ): MediaReadinessDiagnostic => ({
      actual: '4:1',
      assetId: 'image-1',
      code: 'media_aspect_ratio_out_of_tolerance',
      kind: 'image',
      limit: '16:9 (±10%)',
      message: 'twitter: Aspect ratio 4:1 is outside the accepted ratios.',
      platform: CredentialPlatform.TWITTER,
      property: 'aspectRatio',
      severity,
    });

    it('stop the approval when the channel does not take them', async () => {
      world.world.diagnostics = [diagnostic('error')];

      await expect(approve()).rejects.toThrow('Aspect ratio 4:1');
      expect(approvals()).toEqual([]);
      expect(world.mediaChecks).toEqual([
        {
          assetIds: ['image-1'],
          organizationId: ORG,
          platforms: [CredentialPlatform.TWITTER],
        },
      ]);
    });

    it('leave their warnings on the approval, as they are now', async () => {
      const warning = diagnostic('warning');
      world.world.diagnostics = [warning];
      const first = await approve();
      expect(first.provenance.mediaReadinessWarnings).toEqual([warning]);

      const other = { ...warning, actual: '3:1' };
      world.world.diagnostics = [other];
      const second = await approve();
      expect(second.id).toBe(first.id);
      expect(second.provenance.mediaReadinessWarnings).toEqual([other]);

      world.world.diagnostics = [];
      const third = await approve();
      expect(third.provenance).not.toHaveProperty('mediaReadinessWarnings');
    });

    describe('whose brand look failed', () => {
      const FAILURE: MediaAssessmentReason = {
        assetId: 'image-1',
        code: 'generation:enhancement_failed',
        message:
          'Brand enhancement failed; review and approve in the app before publishing.',
        source: 'generation',
      };
      const approveFrom = (origin: ActionOrigin) =>
        runWithActionOrigin({ origin }, () => approve());

      it.each([
        ActionOrigin.WORKFLOW,
        ActionOrigin.MCP,
        ActionOrigin.AGENT,
        ActionOrigin.API,
        ActionOrigin.UNKNOWN,
      ])('need a person: neither approved nor sent for %s', async (origin) => {
        const approval = await queue(await approveFrom(origin));
        world.world.reasons = [FAILURE];

        await expect(approveFrom(origin)).rejects.toThrow(FAILURE.message);
        // The approval counts, not who runs the delivery.
        await expect(
          runWithActionOrigin({ origin: ActionOrigin.UI }, () =>
            claim(approval),
          ),
        ).rejects.toThrow(FAILURE.message);
        expect(statuses()).toEqual([QUEUED]);
      });

      it('go out when a person approved them, with the reason noted', async () => {
        world.world.reasons = [FAILURE];

        const approval = await approveFrom(ActionOrigin.UI);

        expect(approval.provenance.mediaAssessmentReasons).toEqual([FAILURE]);
        await queue(approval);
        await claim(approval);
        expect(statuses()).toEqual([EXECUTING]);
      });
    });
  });

  describe('queueing an approval', () => {
    it('notes who did it', async () => {
      const approval = await approveAndQueue();

      expect(approval.status).toBe(QUEUED);
      expect(approvals()[0].statusTransitions).toMatchObject([
        {},
        { actorId: MEMBER, from: APPROVED, to: QUEUED },
      ]);
    });

    it('twice changes nothing', async () => {
      const approval = await approveAndQueue();
      const before = structuredClone(approvals());

      await queue(approval);

      expect(approvals()).toEqual(before);
    });

    it.each([
      [EXECUTING, CLAIMED],
      [PUBLISHED, CLAIMED],
      [INVALIDATED, NOT_QUEUED],
    ])('that is already %s is refused', async (status, message) => {
      const approval = await approve();
      approvals()[0].status = status;

      await expect(queue(approval)).rejects.toThrow(message);
      expect(statuses()).toEqual([status]);
    });

    it('is done when another run queued it first', async () => {
      const approval = await approve();
      meanwhile('publishApproval.updateMany', () => {
        approvals()[0].status = QUEUED;
      });

      expect((await queue(approval)).status).toBe(QUEUED);
      expect(history()).toEqual(['new > approved']);
    });

    it.each([
      [EXECUTING, CLAIMED],
      [
        INVALIDATED,
        'Publish approval changed concurrently; expected status approved.',
      ],
    ])(
      'is refused when it becomes %s at the same time',
      async (status, message) => {
        const approval = await approve();
        meanwhile('publishApproval.updateMany', () => {
          approvals()[0].status = status;
        });

        await expect(queue(approval)).rejects.toThrow(message);
        expect(statuses()).toEqual([status]);
      },
    );

    it('can be tried again after the queue failed', async () => {
      const approval = await approveAndQueue();

      await world.service.markEnqueueFailed(
        approval.id,
        ORG,
        'queue unavailable',
      );

      expect(approvals()).toMatchObject([
        { lastError: 'queue unavailable', status: FAILED },
      ]);
      expect((await queue(approval)).status).toBe(QUEUED);
    });

    it('finds nothing for another organization', async () => {
      const { id } = await approve();

      await expect(world.service.markQueued(id, 'org-2')).rejects.toMatchObject(
        { status: 404 },
      );
    });
  });

  describe('starting to publish', () => {
    it('claims the approval for this run', async () => {
      const approval = await approveAndQueue();
      pass(MINUTE);
      const startedAt = new Date();

      await expect(claim(approval)).resolves.toMatchObject({
        approval: { id: approval.id, status: EXECUTING },
        executionStartedAt: startedAt.toISOString(),
        isAlreadyPublished: false,
      });
      expect(approvals()).toMatchObject([
        { lastError: null, status: EXECUTING, updatedAt: startedAt },
      ]);
      expect(history().at(-1)).toBe('queued > executing');
    });

    it('is done already when the post was published', async () => {
      const started = await start();
      await complete(started);
      const before = structuredClone(approvals());

      await expect(claim(started.approval)).resolves.toMatchObject({
        executionStartedAt: null,
        isAlreadyPublished: true,
      });
      expect(approvals()).toEqual(before);
    });

    // The worker reads this exact message as a lost claim and leaves the post
    // to the run that holds it, instead of marking the post failed.
    it('is refused while another run holds the approval', async () => {
      const { approval } = await start();
      pass(LEASE - 1);

      await expect(claim(approval)).rejects.toThrow(CLAIMED);
      expect(world.events.at(-1)).toMatchObject({
        action: 'execute',
        integrity: 'blocked',
        outcome: 'failure',
      });
    });

    it('takes over from a run that held the approval too long', async () => {
      const { approval } = await start();
      pass(LEASE);

      const { executionStartedAt } = await claim(approval);

      expect(executionStartedAt).toBe(new Date().toISOString());
      expect(history().slice(-4)).toEqual([
        'queued > executing',
        'executing > failed',
        'failed > queued',
        'queued > executing',
      ]);
    });

    it.each([
      [EXECUTING, CLAIMED],
      [PUBLISHED, CLAIMED],
      [FAILED, NOT_QUEUED],
    ])(
      'is refused when the approval becomes %s at the same time',
      async (status, message) => {
        const approval = await approveAndQueue();
        meanwhile('publishApproval.updateMany', () => {
          approvals()[0].status = status;
        });

        await expect(claim(approval)).rejects.toThrow(message);
        expect(statuses()).toEqual([status]);
      },
    );

    it('is refused when the approval was queued again at the same time', async () => {
      const approval = await approveAndQueue();
      meanwhile('publishApproval.updateMany', () => {
        approvals()[0].updatedAt = new Date(NOW.getTime() + 1);
      });

      await expect(claim(approval)).rejects.toThrow(NOT_QUEUED);
      expect(statuses()).toEqual([QUEUED]);
    });

    it('is refused for an approval that is not queued', async () => {
      await expect(claim(await approve())).rejects.toThrow(NOT_QUEUED);
      expect(statuses()).toEqual([APPROVED]);
    });

    it.each([
      [{ operationId: 'old' }, 'operation identity is stale'],
      [{ versionPinId: 'old' }, 'artifact version identity is stale'],
      [{ organizationId: 'org-2' }, 'not found'],
      [{ postId: 'post-2' }, 'not found'],
    ])('is refused for a job with %j', async (params, message) => {
      const approval = await approveAndQueue();

      await expect(claim(approval, params)).rejects.toThrow(message);
      expect(statuses()).toEqual([QUEUED]);
    });

    const SCOPE_CHANGED = 'scope no longer matches the canonical Post';
    it.each<[string, string, () => void]>([
      [
        'its text changed',
        'Conflict Exception',
        () => {
          world.post.description = 'New text';
        },
      ],
      [
        'its date changed',
        'schedule intent does not match',
        () => {
          world.post.scheduledDate = new Date('2026-07-15T10:00:00.000Z');
        },
      ],
      [
        'its timezone changed',
        'schedule intent does not match',
        () => {
          world.post.timezone = 'Europe/Malta';
        },
      ],
      [
        'it moved to another brand',
        SCOPE_CHANGED,
        () => {
          world.post.brandId = 'brand-2';
        },
      ],
      [
        'its plan changed',
        SCOPE_CHANGED,
        () => {
          world.post.agentContextVersion = 5;
        },
      ],
      [
        'it has another account',
        SCOPE_CHANGED,
        () => {
          world.post.credentialId = 'credential-2';
        },
      ],
      [
        'it points to another approval',
        SCOPE_CHANGED,
        () => {
          world.post.publishApprovalId = 'other';
        },
      ],
      [
        'the approval was altered',
        SCOPE_CHANGED,
        () => {
          approvals()[0].actorUserId = 'owner-1';
        },
      ],
      [
        'it was cancelled',
        'cannot be approved from cancelled',
        () => {
          world.post.targetExecutionState = TargetExecutionState.CANCELLED;
        },
      ],
      ...(
        [
          ['is disconnected', { isConnected: false }],
          ['was removed', { isDeleted: true }],
          ['is of another brand', { brandId: 'brand-2' }],
          ['is of another organization', { organizationId: 'org-2' }],
          ['is on another network', { platform: 'INSTAGRAM' }],
        ] as const
      ).map(([name, columns]): [string, string, () => void] => [
        `its account ${name}`,
        'Reconnect it',
        () => {
          Object.assign(world.rows('credential')[0], columns);
        },
      ]),
    ])('ends the approval when %s', async (_name, message, change) => {
      const approval = await approveAndQueue();
      change();

      await expect(claim(approval)).rejects.toThrow(message);

      expect(statuses()).toEqual([INVALIDATED]);
      expectNoApproval();
    });

    // Without a credential for this network, any connected account would match.
    it('ends the approval for a network that has no accounts', async () => {
      world.post.platform = CredentialPlatform.PRODUCT_HUNT;
      const approval = await approveAndQueue();

      await expect(claim(approval)).rejects.toThrow(
        'destination is no longer authorized',
      );
      expect(statuses()).toEqual([INVALIDATED]);
    });
  });

  describe('finishing', () => {
    it('stores that the post was published', async () => {
      const started = await start();
      pass(LEASE - 1);

      const approval = await complete(started);

      expect(approval.status).toBe(PUBLISHED);
      expect(approvals()).toMatchObject([
        { executedAt: new Date(), lastError: null, status: PUBLISHED },
      ]);
      expect(history().at(-1)).toBe('executing > published');
      expect(world.events.at(-1)).toMatchObject({
        action: 'execute',
        integrity: 'matched',
        outcome: 'success',
      });
    });

    it.each([
      ['provider failed', 'provider failed'],
      [undefined, 'Provider execution failed.'],
    ])('stores why it failed (%s)', async (error, lastError) => {
      const started = await start();

      await complete(started, { error, isSuccessful: false });

      expect(approvals()).toMatchObject([{ lastError, status: FAILED }]);
      expect(approvals()[0].executedAt).toBeUndefined();
      expect(world.events.at(-1)).toMatchObject({
        action: 'execute',
        outcome: 'failure',
      });
    });

    it('twice changes nothing', async () => {
      const started = await start();
      await complete(started);
      const before = structuredClone(approvals());

      await complete(started);

      expect(approvals()).toEqual(before);
    });

    it.each([
      [
        'an earlier run',
        { executionStartedAt: '2026-07-13T21:59:00.000Z' },
        'lease is stale or has been reclaimed',
      ],
      ['another job', { operationId: 'old' }, 'operation identity is stale'],
      [
        'another version',
        { versionPinId: 'old' },
        'artifact version identity is stale',
      ],
    ])('is refused for %s', async (_name, params, message) => {
      const started = await start();

      await expect(complete(started, params)).rejects.toThrow(message);
      expect(statuses()).toEqual([EXECUTING]);
    });

    it('is refused for a run that took too long', async () => {
      const started = await start();
      pass(LEASE);

      await expect(complete(started)).rejects.toThrow('lease has expired');
      expect(statuses()).toEqual([EXECUTING]);
    });

    it('is refused when the approval changes at the same time', async () => {
      const started = await start();
      meanwhile('publishApproval.updateMany', () => {
        approvals()[0].updatedAt = new Date(NOW.getTime() + 1);
      });

      await expect(complete(started)).rejects.toThrow(
        'lease changed before completion',
      );
      expect(statuses()).toEqual([EXECUTING]);
    });

    it('is refused for an approval no run started', async () => {
      const approval = await approveAndQueue();

      await expect(
        complete({ approval, executionStartedAt: NOW.toISOString() }),
      ).rejects.toThrow('cannot complete from queued');
    });
  });

  describe('dropping the approval of a post', () => {
    const drop = (
      transaction?: Prisma.TransactionClient,
      defer?: (emit: () => void) => void,
    ) =>
      world.service.invalidatePost(
        ORG,
        POST,
        'The post was edited.',
        MEMBER,
        transaction,
        defer,
      );

    it('leaves no sign of it on the post, and says who and why', async () => {
      await approveAndQueue();

      await drop();

      expect(approvals()).toMatchObject([
        {
          invalidatedAt: NOW,
          invalidationReason: 'The post was edited.',
          status: INVALIDATED,
        },
      ]);
      expect((approvals()[0].statusTransitions as Row[]).at(-1)).toMatchObject({
        actorId: MEMBER,
        from: QUEUED,
        reason: 'The post was edited.',
        to: INVALIDATED,
      });
      expectNoApproval();
      expect(world.events.at(-1)).toMatchObject({
        action: 'revoke',
        integrity: 'not_applicable',
        outcome: 'success',
      });
    });

    it('is refused while the post is being published', async () => {
      const { approval } = await start();

      await expect(drop()).rejects.toThrow('provider execution is in flight');
      expect(statuses()).toEqual([EXECUTING]);
      expect(world.post.publishApprovalId).toBe(approval.id);
    });

    it('is refused when a run starts to publish at the same time', async () => {
      const approval = await approveAndQueue();
      meanwhile('publishApproval.update', () => {
        approvals()[0].status = EXECUTING;
      });

      await expect(drop()).rejects.toThrow(
        'changed while it was being invalidated',
      );
      expect(statuses()).toEqual([EXECUTING]);
      expect(world.post.publishApprovalId).toBe(approval.id);
    });

    it('drops nothing when the post cannot be saved', async () => {
      const { id } = await approve();
      meanwhile('post.updateMany', () => {
        throw new Error('Connection lost');
      });

      await expect(drop()).rejects.toThrow('Connection lost');
      expect(statuses()).toEqual([APPROVED]);
      expect(world.post.publishApprovalId).toBe(id);
    });

    it('is logged only once the given transaction is stored', async () => {
      await approve();
      const logged = world.events.length;
      const later: Array<() => void> = [];

      await inTransaction((transaction) =>
        drop(transaction, (emit) => later.push(emit)),
      );

      expect(statuses()).toEqual([INVALIDATED]);
      expect(world.events).toHaveLength(logged);
      for (const emit of later) emit();
      expect(world.events.slice(logged)).toMatchObject([{ action: 'revoke' }]);
    });

    it('is undone with the given transaction, and not logged', async () => {
      const { id } = await approve();
      const logged = world.events.length;

      await expect(
        inTransaction(async (transaction) => {
          await drop(transaction, () => {});
          expect(statuses()).toEqual([INVALIDATED]);
          throw new Error('Stopped');
        }),
      ).rejects.toThrow('Stopped');

      expect(statuses()).toEqual([APPROVED]);
      expect(world.post.publishApprovalId).toBe(id);
      expect(world.events).toHaveLength(logged);
    });
  });

  describe('editing a post', () => {
    const check = (transaction?: Prisma.TransactionClient) =>
      world.service.assertPostMutable(ORG, POST, transaction);

    it('is allowed while no run publishes it', async () => {
      await approveAndQueue();

      await expect(check()).resolves.toBeUndefined();
    });

    it('is refused while a run publishes it', async () => {
      await start();
      pass(LEASE - 1);

      await expect(check()).rejects.toThrow('provider execution is in flight');
    });

    it('looks only at the approvals of the organization', async () => {
      await start();

      await expect(
        world.service.assertPostMutable('org-2', POST),
      ).resolves.toBeUndefined();
    });

    it('is allowed once the run held the approval too long', async () => {
      await start();
      pass(LEASE);

      await check();

      expect(approvals()).toMatchObject([
        {
          lastError: 'Expired publish execution lease was reset for retry.',
          status: QUEUED,
          updatedAt: new Date(),
        },
      ]);
    });

    it('frees the approval only with the transaction it is part of', async () => {
      await start();
      pass(LEASE);

      await expect(
        inTransaction(async (transaction) => {
          await check(transaction);
          expect(statuses()).toEqual([QUEUED]);
          throw new Error('Stopped');
        }),
      ).rejects.toThrow('Stopped');

      expect(statuses()).toEqual([EXECUTING]);
    });

    it('is refused when the run renews its hold at the same time', async () => {
      await start();
      pass(LEASE);
      meanwhile('publishApproval.updateMany', () => {
        approvals()[0].updatedAt = new Date();
      });

      await expect(check()).rejects.toThrow('changed before it could be reset');
      expect(statuses()).toEqual([EXECUTING]);
    });
  });
});
