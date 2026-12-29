import type { PostsService } from '@api/collections/posts/services/posts.service';
import { AgentGenerationDecisionService } from '@api/services/agent-orchestrator/agent-generation-decision.service';
import {
  type ApprovalWorld,
  click,
  createApprovalWorld,
  ORG,
  proposalCard,
  SOURCE,
  THREAD,
  TURBO_ARGS,
  USER,
} from '@api/services/agent-orchestrator/agent-orchestrator-ui-action-mutation.world.testing';
import { createAgentTextDraft } from '@api/services/agent-orchestrator/tools/agent-publish-post-actions';
import { ApiKeyScope, PostVisibility } from '@genfeedai/contracts';
import { ForbiddenException } from '@nestjs/common';

vi.unmock('@genfeedai/prisma');

const confirm = (world: ApprovalWorld, params = click()) =>
  world.service.execute('confirm_mutation', params);
const decline = (world: ApprovalWorld, params = click()) =>
  world.service.execute('decline_mutation', params);
const reprepare = (world: ApprovalWorld) =>
  world.service.execute('reprepare_mutation', click());

const expired = () => new Date(0).toISOString();

/** Nothing ran and the approval is still waiting. */
const expectUntouched = (world: ApprovalWorld) => {
  expect(world.runs).toEqual([]);
  expect(world.approval.status).toBe('PENDING');
  expect(world.replies()).toEqual([]);
};

describe('persisted mutation approvals', () => {
  let world: ApprovalWorld;

  beforeEach(() => {
    world = createApprovalWorld();
  });

  describe('confirming', () => {
    it('runs the stored arguments once and settles the card', async () => {
      const result = await confirm(world);

      expect(world.runs).toMatchObject([
        {
          toolName: 'generate_turbo_content',
          args: TURBO_ARGS,
          context: {
            approvedApprovalId: 'apr-1',
            brandId: 'brand-1',
            organizationId: ORG,
            threadId: THREAD,
            userId: USER,
          },
        },
      ]);
      expect(world.approval.status).toBe('APPROVED');
      expect(world.cards()).toMatchObject([
        {
          ctas: [],
          requiresConfirmation: false,
          data: { status: 'approved', executionStatus: 'completed' },
        },
      ]);
      expect(result.message.content).toBe('Approved action completed.');
      expect(result.creditsUsed).toBe(4);
      // The reply does not repeat the card it resolved.
      expect(world.replies()).toHaveLength(1);
      expect(JSON.stringify(world.replies()[0]?.metadata)).not.toContain(
        SOURCE,
      );
    });

    it('records the consent before the tool runs, outside any transaction', async () => {
      world.executor.run = async () => {
        expect(world.approval.status).toBe('APPROVED');
        expect(world.cards()[0]?.data).toMatchObject({
          status: 'approved',
          executionStatus: 'running',
        });
        // Would never settle if the approval still held a transaction open.
        await world.prisma.$transaction(async () => undefined);
        return { success: true, creditsUsed: 4 };
      };

      await confirm(world);

      expect(world.runs).toHaveLength(1);
    });

    it.each([
      ['confirm_mutation', 'Approved, running'],
      ['decline_mutation', 'Declined'],
    ] as const)(
      'stops the saved tool result saying it waits once %s is clicked',
      async (action, summary) => {
        const waiting = {
          status: 'completed',
          toolName: 'generate_turbo_content',
          result: { summary: 'Waiting for your approval' },
        };
        const unrelated = { ...waiting, toolName: 'get_brands' };
        Object.assign(world.proposal, {
          metadata: {
            uiActions: [{ ...proposalCard(), title: 'Generate turbo content' }],
          },
          toolCalls: [unrelated, waiting],
        });
        let whileRunning: unknown;
        world.executor.run = async () => {
          whileRunning = structuredClone(world.proposal.toolCalls);
          return { success: true, creditsUsed: 4 };
        };

        await world.service.execute(action, click());

        const settled = [unrelated, { ...waiting, result: { summary } }];
        expect(
          action === 'confirm_mutation'
            ? whileRunning
            : world.proposal.toolCalls,
        ).toEqual(settled);
      },
    );

    it.each([
      [
        'a finished run',
        { success: true, creditsUsed: 4 },
        'Approved and completed',
      ],
      [
        'a failed run',
        { success: false, creditsUsed: 0, error: 'Provider unavailable' },
        'Provider unavailable',
      ],
    ])(
      'replaces "Approved, running" with the outcome of %s',
      async (_name, outcome, summary) => {
        Object.assign(world.proposal, {
          metadata: {
            uiActions: [{ ...proposalCard(), title: 'Generate turbo content' }],
          },
          toolCalls: [
            {
              status: 'completed',
              toolName: 'generate_turbo_content',
              result: { summary: 'Waiting for your approval' },
            },
          ],
        });
        world.executor.run = async () => outcome;

        await confirm(world);

        expect(world.proposal.toolCalls).toMatchObject([
          { result: { summary } },
        ]);
      },
    );

    it('settles every stored copy of the card and runs once', async () => {
      world.addMessage('message-2', [proposalCard()]);

      await confirm(world);

      for (const id of ['message-1', 'message-2'])
        expect(world.cards(id)[0]?.data.status).toBe('approved');
      expect(world.runs).toHaveLength(1);
    });

    it('announces a queued turbo run with its live card instead of claiming completion', async () => {
      world.executor.run = async () => ({
        success: true,
        creditsUsed: 4,
        data: { status: 'PENDING', totalCount: 3, turboRunId: 'run-1' },
      });

      const result = await confirm(world);

      expect(result.message.content).toContain('Generating 3 posts');
      expect(result.message.content).not.toContain('Approved action completed');
      expect(world.replies()[0]?.metadata).toMatchObject({
        uiActions: [
          {
            ctas: [
              {
                href: '/publishing/approvals/run-1',
                label: 'Open approval queue',
              },
            ],
            platforms: ['twitter'],
            status: 'queued',
            turboRunCount: 3,
            type: 'turbo_run_result_card',
          },
        ],
      });
    });

    it('saves the draft under the approved title and links to it', async () => {
      world.propose('create_post', {
        content: 'Review before publishing.',
        title: 'QA draft',
      });
      const saved: unknown[] = [];
      world.executor.run = async (args, context) =>
        createAgentTextDraft(
          {
            create: async (dto: { description: string; label: string }) => {
              saved.push({ description: dto.description, label: dto.label });
              return { id: 'saved-post-1', label: dto.label };
            },
          } as unknown as PostsService,
          args,
          context as never,
          PostVisibility.PUBLIC,
        );

      const result = await confirm(world);

      expect(saved).toEqual([
        { description: 'Review before publishing.', label: 'QA draft' },
      ]);
      expect(result.message.content).toContain(
        '[QA draft](/publishing/posts/saved-post-1)',
      );
      expect(JSON.stringify(world.replies()[0]?.metadata)).toContain(
        'Open draft',
      );
    });

    it('records a failed run beside the consent and reports it', async () => {
      world.executor.run = async () => ({
        success: false,
        creditsUsed: 0,
        error: 'Provider unavailable',
      });

      const result = await confirm(world);

      expect(result.message.content).toBe(
        'Approved action failed: Provider unavailable',
      );
      expect(result.runOutcome).toMatchObject({ status: 'failed' });
      expect(world.cards()[0]?.data).toMatchObject({
        status: 'approved',
        executionStatus: 'failed',
      });
    });

    it.each([
      [new Error('Provider rejected'), 'Provider rejected'],
      [{ reason: 'rejected' }, 'Approved action execution failed.'],
    ])(
      'marks the card failed and passes on what the tool threw (%#)',
      async (thrown, shown) => {
        world.executor.run = async () => {
          // The thread moved on and was archived while the tool ran.
          Object.assign(world.thread, {
            brandId: 'brand-2',
            contextVersion: 3,
            status: 'archived',
          });
          throw thrown;
        };

        await expect(confirm(world)).rejects.toBe(thrown);

        expect(world.cards()[0]?.data).toMatchObject({
          brandId: 'brand-1',
          scopeVersion: 2,
          status: 'approved',
          executionStatus: 'failed',
          error: shown,
        });
        expect(world.replies()).toEqual([]);
      },
    );

    it('keeps internal database text off the card', async () => {
      world.executor.run = async () => {
        throw new Error(
          'Invalid `prisma.post.create()` invocation: Argument missing',
        );
      };

      await expect(confirm(world)).rejects.toThrow();

      expect(JSON.stringify(world.cards())).not.toContain('prisma.post.create');
    });

    it('reports the failure to settle a card rather than the tool error', async () => {
      let writes = 0;
      world.database.onQuery = (statement) => {
        if (statement === 'agentMessage.updateMany' && ++writes === 2)
          throw new Error('write failed');
      };
      world.executor.run = async () => {
        throw new Error('dispatch failed');
      };

      await expect(confirm(world)).rejects.toThrow('write failed');
    });

    it('finishes on the original card after the thread switched brand', async () => {
      world.executor.run = async () => {
        Object.assign(world.thread, {
          brandId: 'brand-2',
          contextVersion: 3,
          status: 'archived',
        });
        return { success: true, creditsUsed: 4 };
      };

      await confirm(world);

      expect(world.cards()[0]?.data).toMatchObject({
        brandId: 'brand-1',
        scopeVersion: 2,
        executionStatus: 'completed',
      });
      expect(world.replies()).toHaveLength(1);
    });

    it('keeps what another decision wrote to the message while the tool ran', async () => {
      const generation = {
        id: 'generation-1',
        type: 'generation_action_card',
        title: 'Image',
        generationType: 'image',
        data: {
          sourceActionId: 'generation-1',
          brandId: 'brand-1',
          scopeVersion: 2,
          decision: 'pending',
        },
      };
      world.proposal.metadata = { uiActions: [proposalCard(), generation] };
      const decisions = new AgentGenerationDecisionService(world.prisma);
      world.executor.run = async () => {
        await decisions.transition(
          { ...click(), payload: { sourceActionId: generation.id } },
          'declined',
        );
        return { success: true, creditsUsed: 4 };
      };

      await confirm(world);

      expect(world.cards()).toMatchObject([
        { data: { status: 'approved' } },
        { data: { decision: 'declined' } },
      ]);
      // Both decisions queue on the same lock of this user's thread.
      const advisory = world.locks.filter((lock) =>
        lock.sql.includes('pg_advisory'),
      );
      expect(new Set(advisory.map((lock) => lock.values[0])).size).toBe(1);
      expect(advisory[0]?.values[0]).toBe(
        JSON.stringify(['agent-generation-decision', ORG, USER, THREAD]),
      );
      const rowLocks = world.locks.filter((lock) =>
        lock.sql.includes('FOR UPDATE'),
      );
      expect(rowLocks.length).toBeGreaterThan(0);
      for (const lock of rowLocks) {
        expect(lock.sql).toContain('"isDeleted" = false');
        expect(lock.values).toEqual([THREAD, ORG, USER]);
      }
    });

    it('accepts the new card after a brand switch and refuses the old one', async () => {
      const switched = (approvalId: string) => {
        const request = click(approvalId);
        Object.assign(request.context.scope ?? {}, {
          brandId: 'brand-2',
          contextVersion: 3,
        });
        return request;
      };
      Object.assign(world.thread, { brandId: 'brand-2', contextVersion: 3 });

      await expect(confirm(world, switched('apr-1'))).rejects.toThrow('stale');

      Object.assign(world.approval, { id: 'apr-2' });
      world.propose('generate_turbo_content', TURBO_ARGS, 'brand-2', 3);
      world.addMessage('message-2', [
        proposalCard('apr-2', { brandId: 'brand-2', scopeVersion: 3 }),
      ]);
      await confirm(world, switched('apr-2'));

      expect(world.runs).toMatchObject([
        { context: { brandId: 'brand-2', approvedApprovalId: 'apr-2' } },
      ]);
    });
  });

  describe('who and what may be approved', () => {
    it.each(['organizationId', 'userId'])(
      'refuses an approval of another %s',
      async (column) => {
        world.approval[column] = 'other';

        await expect(confirm(world)).rejects.toThrow();

        expectUntouched(world);
      },
    );

    it('refuses an approval clicked from another thread', async () => {
      world.addMessage('message-2', [proposalCard()], { threadId: 'other' });

      await expect(
        confirm(world, { ...click(), threadId: 'other' }),
      ).rejects.toThrow('does not belong');

      expectUntouched(world);
    });

    it('takes no arguments from the client', async () => {
      const request = click();
      request.payload = { ...request.payload, count: 100 };

      await expect(confirm(world, request)).rejects.toThrow(
        'only the original',
      );

      expectUntouched(world);
    });

    it.each([
      { brandId: 'other' },
      { scopeVersion: 3 },
      { scopeVersion: null },
    ])('refuses a stale card %j', async (change) => {
      world.proposal.metadata = {
        uiActions: [proposalCard('apr-1', change)],
      };

      await expect(confirm(world)).rejects.toThrow('stale');

      expectUntouched(world);
    });

    it('refuses a card that names another approval', async () => {
      const card = proposalCard();
      card.data.approvalId = 'other';
      world.proposal.metadata = { uiActions: [card] };

      await expect(confirm(world)).rejects.toThrow('does not match');

      expectUntouched(world);
    });

    it('refuses a click without a stored card', async () => {
      world.proposal.metadata = { uiActions: [] };

      await expect(confirm(world)).rejects.toThrow('was not found');

      expectUntouched(world);
    });

    it('refuses an expired card', async () => {
      world.proposal.metadata = {
        uiActions: [proposalCard('apr-1', { expiresAt: expired() })],
      };

      await expect(confirm(world)).rejects.toThrow('expired');

      expectUntouched(world);
    });

    it('refuses a new decision on an archived thread', async () => {
      world.thread.status = 'archived';

      await expect(decline(world)).rejects.toThrow('active approval thread');

      expectUntouched(world);
    });

    it('refuses a thread that is gone, before reading its cards', async () => {
      world.thread.isDeleted = true;
      const reads: string[] = [];
      world.database.onTransaction = () => {
        world.database.onQuery = (statement) => reads.push(statement);
      };

      await expect(decline(world)).rejects.toThrow('active approval thread');

      expect(reads).toEqual(['agentThread.findFirst']);
      expectUntouched(world);
    });
  });

  describe('what changes between the check and the decision', () => {
    it.each([
      ['points to another approval', { approvalId: 'other' }],
      ['names another action', { sourceActionId: 'other' }],
      ['moved to another context', { scopeVersion: 3 }],
      ['moved to another brand', { brandId: 'other' }],
      ['expired', { expiresAt: new Date(0).toISOString() }],
    ])('refuses a card that %s meanwhile', async (_label, change) => {
      world.database.onTransaction = () => {
        world.proposal.metadata = {
          uiActions: [proposalCard('apr-1', change)],
        };
      };

      await expect(confirm(world)).rejects.toThrow();

      expectUntouched(world);
    });

    it.each([
      ['was removed', []],
      ['was replaced', [{ ...proposalCard(), type: 'other' }]],
    ])('refuses a card that %s meanwhile', async (_label, uiActions) => {
      world.database.onTransaction = () => {
        world.proposal.metadata = { uiActions };
      };

      await expect(confirm(world)).rejects.toThrow();

      expectUntouched(world);
    });

    it('refuses a thread whose brand changed meanwhile', async () => {
      world.database.onTransaction = () => {
        Object.assign(world.thread, { brandId: 'brand-2', contextVersion: 3 });
      };

      await expect(decline(world)).rejects.toThrow('scope is unavailable');

      expectUntouched(world);
    });

    it.each([
      ['confirm_mutation', 'declined'],
      ['decline_mutation', 'approved'],
    ] as const)('refuses %s on a card just %s', async (action, status) => {
      world.database.onTransaction = () => {
        world.proposal.metadata = {
          uiActions: [proposalCard('apr-1', { status })],
        };
      };

      await expect(world.service.execute(action, click())).rejects.toThrow(
        'opposite consent',
      );

      expectUntouched(world);
    });

    it('does not run when another click resolved the approval first', async () => {
      world.database.onTransaction = () => {
        world.database.onQuery = (statement) => {
          if (statement === 'mcpApproval.updateMany')
            world.approval.status = 'APPROVED';
        };
      };

      await expect(confirm(world)).rejects.toThrow('already resolved');

      expect(world.runs).toEqual([]);
    });
  });

  describe('when the consent cannot be saved', () => {
    it.each([
      [
        'the card cannot be written',
        (target: ApprovalWorld) => {
          target.database.onQuery = (statement) => {
            if (statement === 'agentMessage.updateMany')
              throw new Error('write failed');
          };
        },
      ],
      [
        'the commit is lost',
        (target: ApprovalWorld) => {
          target.database.isCommitLost = true;
        },
      ],
    ])('runs nothing and keeps it pending when %s', async (_label, fail) => {
      fail(world);

      await expect(confirm(world)).rejects.toThrow(/failed/);

      expectUntouched(world);
      expect(world.cards()[0]?.data.status).toBe('pending');
    });
  });

  describe('declining', () => {
    it('records the refusal and runs nothing', async () => {
      const result = await decline(world);

      expect(result.message.content).toBe(
        'Action declined. Nothing was executed.',
      );
      expect(world.approval.status).toBe('DECLINED');
      expect(world.cards()[0]?.data).toMatchObject({
        status: 'declined',
        executionStatus: 'cancelled',
      });
      expect(world.runs).toEqual([]);
    });

    it('can be repeated without resolving again', async () => {
      await decline(world);
      const resolvedAt = world.approval.resolvedAt;

      await decline(world);

      expect(world.approval.resolvedAt).toBe(resolvedAt);
      expect(world.replies()).toHaveLength(1);
      expect(world.runs).toEqual([]);
    });

    it('cannot be turned into an approval', async () => {
      await decline(world);

      await expect(confirm(world)).rejects.toThrow('declined');

      expect(world.runs).toEqual([]);
    });

    it('cannot undo an approval', async () => {
      await confirm(world);

      await expect(decline(world)).rejects.toThrow('already approved');

      expect(world.approval.status).toBe('APPROVED');
    });
  });

  describe('confirming again', () => {
    it('replays through the executor without resolving again or a second reply', async () => {
      await confirm(world);
      const resolvedAt = world.approval.resolvedAt;
      world.executor.run = async () => {
        // A finished card never goes back to running.
        expect(world.cards()[0]?.data).toMatchObject({
          executionStatus: 'completed',
        });
        return { success: true, creditsUsed: 0 };
      };

      await confirm(world);

      expect(world.runs).toHaveLength(2);
      expect(world.approval.resolvedAt).toBe(resolvedAt);
      expect(world.replies()).toHaveLength(1);
    });

    it('clears the earlier failure once the replay succeeds', async () => {
      world.executor.run = async () => ({
        success: false,
        creditsUsed: 0,
        error: 'old failure',
      });
      await confirm(world);
      world.executor.run = async () => {
        expect(world.cards()[0]?.data).toMatchObject({
          executionStatus: 'failed',
          error: 'old failure',
        });
        return { success: true, creditsUsed: 7 };
      };

      const result = await confirm(world);

      expect(result.creditsUsed).toBe(7);
      expect(world.cards()[0]?.data).not.toHaveProperty('error');
      expect(world.cards()[0]?.data).toMatchObject({
        executionStatus: 'completed',
      });
    });
  });

  describe('API keys on publishing actions', () => {
    const withKey = (...scopes: ApiKeyScope[]) => {
      const request = click();
      request.context.apiKeyContext = { isApiKey: true, scopes };
      return request;
    };

    it.each([
      ['schedule_post', { postId: 'post-1' }, ApiKeyScope.POSTS_SCHEDULE],
      ['create_post', { confirmed: false }, ApiKeyScope.POSTS_DRAFT],
      [
        'create_post',
        { confirmed: true, scheduledAt: '2030-01-01T00:00:00.000Z' },
        ApiKeyScope.POSTS_SCHEDULE,
      ],
      ['create_post', { confirmed: true }, ApiKeyScope.POSTS_PUBLISH],
    ])(
      'needs the matching scope to run %s %j',
      async (toolName, args, scope) => {
        world.propose(toolName, args);

        await expect(
          confirm(world, withKey(ApiKeyScope.POSTS_APPROVE)),
        ).rejects.toBeInstanceOf(ForbiddenException);
        expectUntouched(world);
        expect(world.locks).toEqual([]);

        await confirm(world, withKey(ApiKeyScope.POSTS_APPROVE, scope));

        expect(world.runs).toHaveLength(1);
      },
    );

    it('lets an approve-only key decline', async () => {
      world.propose('schedule_post', { postId: 'post-1' });

      await decline(world, withKey(ApiKeyScope.POSTS_APPROVE));

      expect(world.approval.status).toBe('DECLINED');
      expect(world.runs).toEqual([]);
    });
  });

  describe('asking for a fresh preview', () => {
    const expireCard = (target: ApprovalWorld) => {
      target.proposal.metadata = {
        uiActions: [proposalCard('apr-1', { expiresAt: expired() })],
      };
    };

    it('swaps every copy for one new pending approval and runs nothing', async () => {
      expireCard(world);
      world.addMessage('message-2', [proposalCard()]);

      await reprepare(world);

      expect(world.approvals()).toMatchObject([
        {
          status: 'DECLINED',
          result: { reason: 'superseded_by_fresh_preview' },
        },
        { status: 'PENDING', arguments: TURBO_ARGS, userId: USER },
      ]);
      const next = String(world.approvals()[1]?.id);
      const [card] = world.cards();
      expect(card).toMatchObject({
        id: `mutation-approval:${next}`,
        requiresConfirmation: true,
        data: {
          approvalId: next,
          status: 'pending',
          brandId: 'brand-1',
          scopeVersion: 2,
          replacesSourceActionId: SOURCE,
        },
        ctas: [{ action: 'confirm_mutation' }, { action: 'decline_mutation' }],
      });
      expect(Date.parse(card?.data.expiresAt ?? '')).toBeGreaterThan(
        Date.now(),
      );
      expect(world.cards('message-2')).toEqual([card]);
      expect(world.runs).toEqual([]);
    });

    it('says again what a refreshed workflow run card approves', async () => {
      world.propose('execute_workflow', { workflowId: 'wf-1' });
      expireCard(world);
      world.publishing.notice = {
        run: {
          areDestinationsKnown: true,
          destinations: [{ brandId: 'brand-1', platform: 'linkedin' }],
          isPublishing: true,
          workflowName: 'Launch',
        },
        workflowFingerprint: 'graph-1',
      };

      await reprepare(world);

      expect(world.cards()[0]?.data).toMatchObject({
        publishNotice:
          'Runs the workflow "Launch", which publishes to LinkedIn.',
      });
    });

    it('refuses while the preview is still valid', async () => {
      await expect(reprepare(world)).rejects.toThrow('has not expired');

      expect(world.approvals()).toHaveLength(1);
    });

    it.each(['APPROVED', 'DECLINED'])(
      'does not rearm %s consent',
      async (status) => {
        world.approval.status = status;
        expireCard(world);

        await expect(reprepare(world)).rejects.toThrow('already resolved');

        expect(world.approvals()).toHaveLength(1);
      },
    );

    it('refuses when the thread changed brand meanwhile', async () => {
      expireCard(world);
      world.database.onTransaction = () => {
        Object.assign(world.thread, { brandId: 'brand-2', contextVersion: 3 });
      };

      await expect(reprepare(world)).rejects.toThrow('unavailable');

      expect(world.approvals()).toHaveLength(1);
    });

    it('keeps the old approval when the new card cannot be written', async () => {
      expireCard(world);
      world.database.onQuery = (statement) => {
        if (statement === 'agentMessage.updateMany')
          throw new Error('write failed');
      };

      await expect(reprepare(world)).rejects.toThrow('write failed');

      expect(world.approvals()).toMatchObject([{ status: 'PENDING' }]);
      expect(world.replies()).toEqual([]);
    });
  });
});
