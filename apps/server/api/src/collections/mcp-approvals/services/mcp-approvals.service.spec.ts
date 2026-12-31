import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { testMcpApprovalPricing } from '@api/collections/mcp-approvals/schemas/mcp-approval-pricing.fixture';
import type { McpApprovalPricingService } from '@api/collections/mcp-approvals/services/mcp-approval-pricing.service';
import {
  MCP_APPROVAL_RECENT_RUN_WINDOW_MS,
  McpApprovalsService,
} from '@api/collections/mcp-approvals/services/mcp-approvals.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { runWithTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import type { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { ActionOrigin, ActivityKey, ApiKeyScope } from '@genfeedai/contracts';
import { MCP_APPROVAL_EXCLUDED_INDEXES_ARGUMENT } from '@genfeedai/contracts/interfaces';
import { type McpApproval, Prisma } from '@genfeedai/prisma';
import type { LoggerService } from '@libs/logger/logger.service';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

describe('McpApprovalsService', () => {
  const mcpApproval = {
    count: vi.fn(),
    create: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  };

  /** Runs transactions one at a time once they take the advisory lock. */
  function buildPrisma(models: { credential?: { findMany: Mock } } = {}) {
    let queue: Promise<unknown> = Promise.resolve();
    return asPrismaService({
      $transaction: async (
        work: (transaction: unknown) => Promise<unknown>,
      ) => {
        let release = () => {};
        try {
          return await work({
            $executeRaw: async () => {
              const turn = queue;
              queue = new Promise<void>((resolve) => {
                release = resolve;
              });
              await turn;
            },
            mcpApproval,
          });
        } finally {
          release();
        }
      },
      mcpApproval,
      ...models,
    });
  }

  const mockLogger: Partial<LoggerService> = {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };

  const mockNotificationsPublisher: Partial<ActivityRecorderService> = {
    record: vi.fn(),
  };

  /** Updates that decide an approval: closing stale ones as expired does not count. */
  function updatesOtherThanExpiry() {
    return mcpApproval.updateMany.mock.calls.filter(
      ([args]) => args?.data?.result?.reason !== 'expired',
    );
  }

  let service: McpApprovalsService;
  const brandAccess = { resolve: vi.fn(), assert: vi.fn() };
  const actor: AuthenticatedUser = {
    id: 'auth-provider-id',
    userId: 'canonical-user',
    organizationId: 'org-1',
    brandId: 'brand-1',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    brandAccess.resolve.mockResolvedValue({ role: 'OWNER' });
    brandAccess.assert.mockResolvedValue(undefined);
    mcpApproval.count.mockResolvedValue(0);
    mcpApproval.findFirst.mockResolvedValue({
      id: 'outside-transaction',
      toolName: 'generate_turbo_content',
      status: 'PENDING',
    });
    mcpApproval.updateMany.mockResolvedValue({ count: 1 });

    service = new McpApprovalsService(
      buildPrisma(),
      mockLogger as LoggerService,
      mockNotificationsPublisher as ActivityRecorderService,
      brandAccess as unknown as BrandAccessService,
    );
  });

  describe('createPending expiry', () => {
    it('closes approvals pending for over seven days as expired before it counts them', async () => {
      mcpApproval.findFirst.mockResolvedValue(null);
      mcpApproval.create.mockResolvedValue({ id: 'fresh', status: 'PENDING' });

      await service.createPending('org-1', 'canonical-user', 'create_post', {
        brandId: 'brand-1',
      });

      const expiry = mcpApproval.updateMany.mock.calls
        .map(([args]) => args)
        .find((args) => args?.data?.result?.reason === 'expired');
      expect(expiry).toMatchObject({
        data: { status: 'DECLINED' },
        where: { organizationId: 'org-1', status: 'PENDING' },
      });
      expect(mcpApproval.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
        mcpApproval.count.mock.invocationCallOrder[0] ?? Infinity,
      );
    });
  });

  describe('findStatusForActor', () => {
    it('fails closed when brand authorization is unavailable', async () => {
      const unavailable = new McpApprovalsService(
        buildPrisma(),
        mockLogger as LoggerService,
        mockNotificationsPublisher as ActivityRecorderService,
      );
      await expect(
        unavailable.findStatusForActor('approval-1', actor),
      ).rejects.toThrow(ForbiddenException);
      expect(mcpApproval.findFirst).not.toHaveBeenCalled();
    });
    beforeEach(() => {
      mcpApproval.findFirst.mockResolvedValue({
        id: 'approval-1',
        userId: actor.userId,
        organizationId: actor.organizationId,
        toolName: 'create_post',
        arguments: { brandId: 'brand-1', confirmed: false },
        status: 'PENDING',
      });
    });

    it('queries only the current organization, canonical actor and nondeleted approval', async () => {
      await service.findStatusForActor('approval-1', actor);
      expect(mcpApproval.findFirst).toHaveBeenCalledWith({
        where: {
          id: 'approval-1',
          organizationId: 'org-1',
          userId: 'canonical-user',
          isDeleted: false,
        },
      });
      expect(brandAccess.assert).toHaveBeenCalledWith(
        expect.objectContaining({ userId: 'canonical-user' }),
        'brand-1',
      );
      expect(updatesOtherThanExpiry()).toEqual([]);
    });

    it('uses the validated selected tenant without changing the canonical actor', async () => {
      await runWithTenantReadScope(
        { organizationId: 'selected-org', isOrganizationOverride: true },
        () => service.findStatusForActor('approval-1', actor),
      );
      expect(mcpApproval.findFirst).toHaveBeenCalledWith({
        where: {
          id: 'approval-1',
          organizationId: 'selected-org',
          userId: 'canonical-user',
          isDeleted: false,
        },
      });
      expect(brandAccess.resolve).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId: 'selected-org',
          userId: 'canonical-user',
        }),
      );
      expect(actor.organizationId).toBe('org-1');
    });

    it('conceals approvals missing from the validated selected tenant', async () => {
      mcpApproval.findFirst.mockResolvedValue(null);
      await expect(
        runWithTenantReadScope(
          { organizationId: 'selected-org', isOrganizationOverride: true },
          () => service.findPricingForActor('approval-1', actor),
        ),
      ).rejects.toThrow(NotFoundException);
      expect(brandAccess.resolve).not.toHaveBeenCalled();
    });

    it('conceals a missing or foreign approval', async () => {
      mcpApproval.findFirst.mockResolvedValue(null);
      await expect(
        service.findStatusForActor('foreign', actor),
      ).rejects.toThrow(NotFoundException);
      expect(brandAccess.resolve).not.toHaveBeenCalled();
    });

    it('denies a revoked brand membership', async () => {
      brandAccess.assert.mockRejectedValueOnce(
        new Error('Brand access denied'),
      );
      await expect(
        service.findStatusForActor('approval-1', actor),
      ).rejects.toThrow('Brand access denied');
    });

    it('checks the approval brand, not the key ambient brand, for API keys', async () => {
      await service.findStatusForActor('approval-1', {
        ...actor,
        isApiKey: true,
        scopes: [ApiKeyScope.POSTS_DRAFT],
        brandId: 'brand-2',
      });
      expect(brandAccess.assert).toHaveBeenCalledTimes(1);
      expect(brandAccess.assert).toHaveBeenCalledWith(
        expect.anything(),
        'brand-1',
      );
    });

    it('denies a key whose owner has no access to the approval brand', async () => {
      brandAccess.assert.mockRejectedValueOnce(
        new Error('Brand access denied'),
      );
      await expect(
        service.findStatusForActor('approval-1', {
          ...actor,
          isApiKey: true,
          scopes: [ApiKeyScope.POSTS_DRAFT],
          brandId: 'brand-2',
        }),
      ).rejects.toThrow('Brand access denied');
    });

    it('rechecks the underlying publishing operation scope', async () => {
      mcpApproval.findFirst.mockResolvedValue({
        toolName: 'create_post',
        arguments: { confirmed: true },
      });
      await expect(
        service.findStatusForActor('approval-1', {
          ...actor,
          isApiKey: true,
          scopes: [ApiKeyScope.POSTS_DRAFT],
        }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          code: 'API_KEY_PUBLISHING_SCOPE_REQUIRED',
        }),
      });
      expect(brandAccess.assert).not.toHaveBeenCalled();
    });

    it('denies a key a publishing approval that has no brand binding', async () => {
      mcpApproval.findFirst.mockResolvedValue({
        toolName: 'create_post',
        arguments: { confirmed: false },
      });
      await expect(
        service.findStatusForActor('approval-1', {
          ...actor,
          isApiKey: true,
          scopes: [ApiKeyScope.POSTS_DRAFT],
        }),
      ).rejects.toThrow('Approval is not bound to a brand');
      expect(brandAccess.assert).not.toHaveBeenCalled();
    });
  });

  describe('server-prepared generation quote persistence', () => {
    function pricedService() {
      const quote = testMcpApprovalPricing();
      const prepare = vi.fn().mockResolvedValue(quote);
      const priced = new McpApprovalsService(
        buildPrisma(),
        mockLogger as LoggerService,
        mockNotificationsPublisher as ActivityRecorderService,
        brandAccess as unknown as BrandAccessService,
        { prepare } as unknown as McpApprovalPricingService,
      );
      return { priced, prepare, quote };
    }

    it('stores the canonical quote separately from unchanged consent arguments', async () => {
      const { priced, prepare, quote } = pricedService();
      const args = {
        type: 'image',
        model: 'selected-model',
        maximumCredits: 999,
      };
      mcpApproval.findFirst.mockResolvedValue(null);
      mcpApproval.create.mockResolvedValue({
        id: 'priced',
        pricingQuote: quote,
      });
      await priced.createPending('org-1', 'user-1', 'generate', args);
      expect(prepare).toHaveBeenCalledWith('generate', args, {
        organizationId: 'org-1',
        userId: 'user-1',
      });
      expect(mcpApproval.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          arguments: args,
          pricingQuote: quote,
          toolName: 'generate',
          organizationId: 'org-1',
          userId: 'user-1',
        }),
      });
    });

    it('reuses the frozen quote for the existing consent identity without repricing', async () => {
      const { priced, prepare, quote } = pricedService();
      const existing = { id: 'priced', status: 'PENDING', pricingQuote: quote };
      mcpApproval.findFirst.mockResolvedValue(existing);
      await expect(
        priced.createPending('org-1', 'user-1', 'generate', {
          type: 'image',
          model: 'selected-model',
        }),
      ).resolves.toBe(existing);
      expect(prepare).not.toHaveBeenCalled();
      expect(mcpApproval.create).not.toHaveBeenCalled();
      expect(updatesOtherThanExpiry()).toEqual([]);
    });

    it('requires fresh consent for a legacy visual approval with no quote evidence', async () => {
      const { priced, prepare } = pricedService();
      mcpApproval.findFirst.mockResolvedValue({
        id: 'legacy',
        status: 'PENDING',
        pricingQuote: null,
      });
      await expect(
        priced.createPending('org-1', 'user-1', 'generate', {
          type: 'video',
          model: 'selected-model',
        }),
      ).rejects.toThrow('no verified quote');
      expect(prepare).not.toHaveBeenCalled();
      expect(updatesOtherThanExpiry()).toEqual([]);
    });

    it('keeps priced generation unavailable when the canonical quote service is missing', async () => {
      mcpApproval.findFirst.mockResolvedValue(null);
      await expect(
        service.createPending('org-1', 'user-1', 'generate', {
          type: 'image',
          model: 'selected-model',
        }),
      ).rejects.toThrow('pricing is unavailable');
      expect(mcpApproval.create).not.toHaveBeenCalled();
    });
  });

  describe('createPending for a YouTube target', () => {
    const credential = { findMany: vi.fn() };
    let withCredentials: McpApprovalsService;
    const youtubeRelease = {
      releases: [
        { targets: [{ credentialId: 'cred-x', platform: 'twitter' }] },
        { targets: [{ credentialId: 'cred-yt', platform: 'youtube' }] },
      ],
    };

    beforeEach(() => {
      mcpApproval.findFirst.mockResolvedValue(null);
      mcpApproval.create.mockResolvedValue({ id: 'approval-yt' });
      credential.findMany.mockResolvedValue([]);
      withCredentials = new McpApprovalsService(
        buildPrisma({ credential }),
        mockLogger as LoggerService,
        mockNotificationsPublisher as ActivityRecorderService,
        brandAccess as unknown as BrandAccessService,
      );
    });

    it.each([ActionOrigin.MCP, ActionOrigin.API])(
      'refuses a %s caller before any approval exists',
      async (origin) => {
        await expect(
          runWithActionOrigin({ origin }, () =>
            withCredentials.createPending(
              'org-1',
              'user-1',
              'schedule_release',
              youtubeRelease,
            ),
          ),
        ).rejects.toMatchObject({
          response: { code: 'youtube_app_only' },
        });
        expect(mcpApproval.create).not.toHaveBeenCalled();
      },
    );

    it('refuses bulk generation that names YouTube', async () => {
      await expect(
        runWithActionOrigin({ origin: ActionOrigin.MCP }, () =>
          withCredentials.createPending(
            'org-1',
            'user-1',
            'generate_monthly_content',
            { platforms: ['instagram', 'youtube'] },
          ),
        ),
      ).rejects.toMatchObject({ response: { code: 'youtube_app_only' } });
      expect(mcpApproval.create).not.toHaveBeenCalled();
    });

    it('refuses a target named only by a YouTube credential', async () => {
      credential.findMany.mockResolvedValue([{ id: 'cred-yt' }]);

      await expect(
        runWithActionOrigin({ origin: ActionOrigin.MCP }, () =>
          withCredentials.createPending('org-1', 'user-1', 'schedule_release', {
            release: { targets: [{ credentialId: 'cred-yt' }] },
          }),
        ),
      ).rejects.toMatchObject({ response: { code: 'youtube_app_only' } });
      expect(credential.findMany.mock.calls[0]?.[0]?.where).toMatchObject({
        id: { in: ['cred-yt'] },
        organizationId: 'org-1',
        platform: 'YOUTUBE',
      });
      expect(mcpApproval.create).not.toHaveBeenCalled();
    });

    it('still opens an approval for an outside caller with no YouTube target', async () => {
      const result = await runWithActionOrigin(
        { origin: ActionOrigin.MCP },
        () =>
          withCredentials.createPending('org-1', 'user-1', 'schedule_release', {
            releases: [youtubeRelease.releases[0]],
          }),
      );

      expect(result).toEqual({ id: 'approval-yt' });
    });

    it('opens a YouTube approval for a member in the app', async () => {
      const result = await runWithActionOrigin(
        { origin: ActionOrigin.UI },
        () =>
          withCredentials.createPending(
            'org-1',
            'user-1',
            'schedule_release',
            youtubeRelease,
          ),
      );

      expect(result).toEqual({ id: 'approval-yt' });
    });

    describe.each(['approve', 'decline'] as const)('%s', (decision) => {
      const resolveFor = (origin: ActionOrigin) => {
        mcpApproval.findFirst.mockResolvedValue({
          arguments: { release: { targets: [{ credentialId: 'cred-yt' }] } },
          id: 'approval-yt',
          status: 'PENDING',
          toolName: 'create_scheduled_release',
        });
        mcpApproval.updateMany.mockResolvedValue({ count: 1 });
        credential.findMany.mockResolvedValue([{ id: 'cred-yt' }]);
        return runWithActionOrigin({ origin }, () =>
          withCredentials.resolve('approval-yt', 'org-1', decision),
        );
      };
      const decided = () =>
        mcpApproval.updateMany.mock.calls.filter(
          ([args]) => args.where.id === 'approval-yt',
        );

      it.each([ActionOrigin.MCP, ActionOrigin.API])(
        'is refused to a %s caller and leaves the request pending',
        async (origin) => {
          await expect(resolveFor(origin)).rejects.toMatchObject({
            response: { code: 'youtube_app_only' },
          });
          expect(decided()).toEqual([]);
        },
      );

      it('stays open to a member in the app', async () => {
        await resolveFor(ActionOrigin.UI);
        expect(decided()).toHaveLength(1);
      });
    });
  });

  describe('createPending', () => {
    it('creates a PENDING approval row and records the approval request activity', async () => {
      const fakeApproval = {
        id: 'approval-1',
        organizationId: 'org-1',
        userId: 'user-1',
        toolName: 'delete_file',
        arguments: { path: '/tmp/file.txt' },
        status: 'PENDING',
        createdAt: new Date(),
      };
      mcpApproval.findFirst.mockResolvedValue(null);
      mcpApproval.create.mockResolvedValue(fakeApproval);
      (
        mockNotificationsPublisher.record as ReturnType<typeof vi.fn>
      ).mockResolvedValue(undefined);

      const result = await service.createPending(
        'org-1',
        'user-1',
        'delete_file',
        { path: '/tmp/file.txt' },
      );

      expect(mcpApproval.create).toHaveBeenCalledWith({
        data: {
          arguments: { path: '/tmp/file.txt' },
          idempotencyKey: expect.any(String),
          organizationId: 'org-1',
          status: 'PENDING',
          toolName: 'delete_file',
          userId: 'user-1',
        },
      });
      expect(mockNotificationsPublisher.record).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ toolName: 'delete_file' }),
          key: ActivityKey.MCP_APPROVAL_REQUESTED,
          organizationId: 'org-1',
          userId: 'user-1',
        }),
      );
      expect(result).toEqual(fakeApproval);
    });

    it('drops posts a call names as left out: only an approve records them (#13003)', async () => {
      mcpApproval.findFirst.mockResolvedValue(null);
      mcpApproval.create.mockResolvedValue({ id: 'approval-2' });

      await service.createPending('org-1', 'user-1', 'delete_file', {
        releases: [{ a: 1 }, { b: 2 }],
        [MCP_APPROVAL_EXCLUDED_INDEXES_ARGUMENT]: [1],
      });

      expect(mcpApproval.create.mock.calls[0]?.[0]?.data.arguments).toEqual({
        releases: [{ a: 1 }, { b: 2 }],
      });
    });

    it('creates fresh approval identities for the same arguments after a context switch', async () => {
      mcpApproval.findFirst.mockResolvedValue(null);
      mcpApproval.create.mockImplementation(async ({ data }) => ({
        ...data,
        id: data.idempotencyKey,
      }));
      const first = await service.createPending(
        'org-1',
        'user-1',
        'generate_turbo_content',
        { count: 3 },
        {
          threadId: 'thread-1',
          scope: { brandId: 'brand-1', contextVersion: 1 },
        },
      );
      const second = await service.createPending(
        'org-1',
        'user-1',
        'generate_turbo_content',
        { count: 3 },
        {
          threadId: 'thread-1',
          scope: { brandId: 'brand-2', contextVersion: 2 },
        },
      );
      expect(second.idempotencyKey).not.toBe(first.idempotencyKey);
      expect(mcpApproval.create).toHaveBeenCalledTimes(2);
      expect(updatesOtherThanExpiry()).toEqual([]);
    });

    it('returns an existing PENDING or APPROVED row for the same logical write', async () => {
      const existing = {
        id: 'approval-existing',
        organizationId: 'org-1',
        status: 'PENDING',
        toolName: 'delete_file',
      };
      mcpApproval.findFirst.mockResolvedValue(existing);

      const result = await service.createPending(
        'org-1',
        'user-1',
        'delete_file',
        { path: '/tmp/file.txt' },
      );

      expect(result).toEqual(existing);
      expect(mcpApproval.create).not.toHaveBeenCalled();
    });

    it('returns an approval of the same call that ran recently when asked (#13003)', async () => {
      const ran = {
        executedAt: new Date(),
        id: 'approval-ran',
        organizationId: 'org-1',
        status: 'APPROVED',
        toolName: 'create_scheduled_release',
      };
      mcpApproval.findFirst.mockResolvedValueOnce(ran);
      const before = Date.now();

      const result = await service.createPending(
        'org-1',
        'user-1',
        'create_scheduled_release',
        { release: { title: 'Launch' } },
        { isRecentRunIncluded: true },
      );

      expect(result).toEqual(ran);
      expect(mcpApproval.create).not.toHaveBeenCalled();
      const { where } = mcpApproval.findFirst.mock.calls[0][0] as {
        where: {
          executedAt: { gte: Date };
          idempotencyKey: string;
          status: string;
        };
      };
      expect(where.status).toBe('APPROVED');
      expect(typeof where.idempotencyKey).toBe('string');
      expect(where.executedAt.gte.getTime()).toBeGreaterThanOrEqual(
        before - MCP_APPROVAL_RECENT_RUN_WINDOW_MS,
      );
      expect(where.executedAt.gte.getTime()).toBeLessThanOrEqual(
        Date.now() - MCP_APPROVAL_RECENT_RUN_WINDOW_MS,
      );
    });

    it('never looks for a recent run unless asked', async () => {
      mcpApproval.findFirst.mockResolvedValue(null);
      mcpApproval.create.mockImplementation(async ({ data }) => ({
        ...data,
        id: 'approval-new',
      }));

      await service.createPending('org-1', 'user-1', 'delete_file', {
        path: '/tmp/file.txt',
      });

      expect(mcpApproval.findFirst).toHaveBeenCalledTimes(1);
      expect(mcpApproval.findFirst.mock.calls[0][0]).toMatchObject({
        where: { executedAt: null },
      });
    });

    it('treats an executed approval as finished and opens a new one for the same call', async () => {
      // A small in-memory table that honours the filters createPending sends.
      const rows: Record<string, unknown>[] = [];
      mcpApproval.findFirst.mockImplementation(
        async ({ where }: { where: Record<string, unknown> }) =>
          rows.find(
            (row) =>
              row.idempotencyKey === where.idempotencyKey &&
              (where.executedAt === undefined ||
                row.executedAt === where.executedAt) &&
              (where.status as { in: string[] }).in.includes(
                row.status as string,
              ),
          ) ?? null,
      );
      mcpApproval.create.mockImplementation(
        async ({ data }: { data: Record<string, unknown> }) => {
          const row = {
            ...data,
            executedAt: null,
            id: `approval-${rows.length}`,
          };
          rows.push(row);
          return row;
        },
      );

      const first = await service.createPending(
        'org-1',
        'user-1',
        'delete_file',
        { path: '/tmp/file.txt' },
      );
      const again = await service.createPending(
        'org-1',
        'user-1',
        'delete_file',
        { path: '/tmp/file.txt' },
      );
      // Before it runs, the same call is the same approval.
      expect(again.id).toBe(first.id);

      Object.assign(rows[0], { executedAt: new Date(), status: 'APPROVED' });
      const afterExecution = await service.createPending(
        'org-1',
        'user-1',
        'delete_file',
        { path: '/tmp/file.txt' },
      );

      expect(afterExecution.id).not.toBe(first.id);
      expect(afterExecution.status).toBe('PENDING');
      expect(rows).toHaveLength(2);
    });

    it('reuses the concurrent logical write after the database uniqueness fence wins', async () => {
      const concurrent = { id: 'approval-winner', status: 'PENDING' };
      mcpApproval.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(concurrent);
      mcpApproval.create.mockRejectedValue({ code: 'P2002' });
      await expect(
        service.createPending('org-1', 'user-1', 'delete_file', {}),
      ).resolves.toEqual(concurrent);
      expect(mockNotificationsPublisher.record).not.toHaveBeenCalled();
    });

    it.each(['P2002', 'P2024'])(
      'propagates %s when no concurrent approval can be reused',
      async (code) => {
        const error = { code };
        mcpApproval.findFirst.mockResolvedValue(null);
        mcpApproval.create.mockRejectedValue(error);
        await expect(
          service.createPending('org-1', 'user-1', 'delete_file', {}),
        ).rejects.toBe(error);
      },
    );

    it('throws BadRequestException when the org has reached the pending limit', async () => {
      mcpApproval.findFirst.mockResolvedValue(null);
      mcpApproval.count.mockResolvedValue(100);

      await expect(
        service.createPending('org-1', 'user-1', 'delete_file', {}),
      ).rejects.toThrow(BadRequestException);

      expect(mcpApproval.count).toHaveBeenCalledWith({
        where: {
          isDeleted: false,
          organizationId: 'org-1',
          status: 'PENDING',
        },
      });
      expect(mcpApproval.create).not.toHaveBeenCalled();
    });

    it('lets only one of two requests that arrive together take the last place', async () => {
      let pending = 99;
      mcpApproval.findFirst.mockResolvedValue(null);
      mcpApproval.count.mockImplementation(async () => pending);
      mcpApproval.create.mockImplementation(async ({ data }) => {
        pending += 1;
        return { ...data, id: `approval-${pending}` };
      });

      const results = await Promise.allSettled([
        service.createPending('org-1', 'user-1', 'delete_file', { path: 'a' }),
        service.createPending('org-1', 'user-1', 'delete_file', { path: 'b' }),
      ]);

      expect(results.map(({ status }) => status).sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
      expect(pending).toBe(100);
    });

    it('does NOT throw if recording the request fails (swallows error)', async () => {
      const fakeApproval = {
        id: 'approval-2',
        organizationId: 'org-1',
        userId: 'user-1',
        toolName: 'write_file',
        arguments: {},
        status: 'PENDING',
        createdAt: new Date(),
      };
      mcpApproval.findFirst.mockResolvedValue(null);
      mcpApproval.create.mockResolvedValue(fakeApproval);
      (
        mockNotificationsPublisher.record as ReturnType<typeof vi.fn>
      ).mockRejectedValue(new Error('Redis down'));

      await expect(
        service.createPending('org-1', 'user-1', 'write_file', {}),
      ).resolves.toEqual(fakeApproval);

      expect(mockLogger.error).toHaveBeenCalled();
    });
  });

  describe('resolve', () => {
    it.each(['approve', 'decline'] as const)(
      'uses only the supplied transaction for %s',
      async (decision) => {
        const txApproval = {
          findFirst: vi.fn().mockResolvedValue({
            id: 'approval-tx',
            toolName: 'generate_turbo_content',
            status: 'PENDING',
          }),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        };
        const tx = {
          mcpApproval: txApproval,
        } as unknown as Prisma.TransactionClient;
        await service.resolve(
          'approval-tx',
          'org-1',
          decision,
          { ok: true },
          undefined,
          tx,
        );
        expect(mcpApproval.findFirst).not.toHaveBeenCalled();
        expect(updatesOtherThanExpiry()).toEqual([]);
        expect(txApproval.findFirst).toHaveBeenCalledWith({
          where: {
            id: 'approval-tx',
            organizationId: 'org-1',
            isDeleted: false,
          },
        });
        expect(txApproval.updateMany).toHaveBeenCalledWith({
          where: {
            id: 'approval-tx',
            organizationId: 'org-1',
            isDeleted: false,
            status: 'PENDING',
          },
          data: {
            status: decision === 'approve' ? 'APPROVED' : 'DECLINED',
            resolvedAt: expect.any(Date),
            resolvedOrigin: ActionOrigin.UNKNOWN,
            result: { ok: true },
          },
        });
      },
    );
    it('retains publishing restrictions inside a transaction', async () => {
      const txApproval = {
        findFirst: vi.fn().mockResolvedValue({ toolName: 'post_social_reply' }),
        updateMany: vi.fn(),
      };
      await expect(
        service.resolve(
          'approval-tx',
          'org-1',
          'approve',
          undefined,
          { isApiKey: true, scopes: [ApiKeyScope.POSTS_PUBLISH] },
          { mcpApproval: txApproval } as unknown as Prisma.TransactionClient,
        ),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          code: 'API_KEY_PUBLISHING_SCOPE_REQUIRED',
        }),
      });
      expect(txApproval.updateMany).not.toHaveBeenCalled();
      expect(mcpApproval.findFirst).not.toHaveBeenCalled();
    });
    it.each([null, { id: 'approval-tx', toolName: 'generate_turbo_content' }])(
      'retains transactional missing and lost-race errors for %j',
      async (approval) => {
        const txApproval = {
          findFirst: vi.fn().mockResolvedValue(approval),
          updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        };
        await expect(
          service.resolve(
            'approval-tx',
            'org-1',
            'decline',
            undefined,
            undefined,
            { mcpApproval: txApproval } as unknown as Prisma.TransactionClient,
          ),
        ).rejects.toBeInstanceOf(
          approval ? BadRequestException : NotFoundException,
        );
        expect(mcpApproval.findFirst).not.toHaveBeenCalled();
      },
    );
    it('atomically flips PENDING -> APPROVED via updateMany and sets resolvedAt + result', async () => {
      const updated = {
        id: 'approval-3',
        organizationId: 'org-1',
        status: 'APPROVED',
        resolvedAt: new Date(),
        result: { ok: true },
      };
      mcpApproval.updateMany.mockResolvedValue({ count: 1 });
      mcpApproval.findFirst.mockResolvedValue(updated);

      const result = await service.resolve('approval-3', 'org-1', 'approve', {
        ok: true,
      });

      // The PENDING status is in the WHERE clause — this is the concurrency fence.
      expect(mcpApproval.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'approval-3',
          organizationId: 'org-1',
          isDeleted: false,
          status: 'PENDING',
        },
        data: expect.objectContaining({
          status: 'APPROVED',
          resolvedAt: expect.any(Date),
          result: { ok: true },
        }),
      });
      expect(result).toEqual(updated);
    });

    it('records the posts left out of a batch with the approve (#13003)', async () => {
      mcpApproval.findFirst.mockResolvedValue({
        arguments: { releases: [{ a: 1 }, { b: 2 }, { c: 3 }] },
        id: 'approval-5',
        status: 'PENDING',
        toolName: 'create_scheduled_release',
      });
      mcpApproval.updateMany.mockResolvedValue({ count: 1 });

      await service.resolve(
        'approval-5',
        'org-1',
        'approve',
        undefined,
        undefined,
        undefined,
        [2, 0],
      );

      expect(mcpApproval.updateMany.mock.calls[0]?.[0]).toMatchObject({
        data: {
          arguments: {
            releases: [{ a: 1 }, { b: 2 }, { c: 3 }],
            [MCP_APPROVAL_EXCLUDED_INDEXES_ARGUMENT]: [0, 2],
          },
          status: 'APPROVED',
        },
        where: { status: 'PENDING' },
      });
    });

    it('leaves the arguments alone on an approve that keeps every post', async () => {
      mcpApproval.findFirst.mockResolvedValue({ id: 'approval-6' });
      mcpApproval.updateMany.mockResolvedValue({ count: 1 });

      await service.resolve('approval-6', 'org-1', 'approve');

      expect(
        mcpApproval.updateMany.mock.calls[0]?.[0]?.data,
      ).not.toHaveProperty('arguments');
    });

    it.each([
      [ActionOrigin.UI, 'approve'],
      [ActionOrigin.MCP, 'approve'],
      [ActionOrigin.MCP, 'decline'],
    ] as const)(
      'records a %s %s as the deciding surface and member',
      async (origin, decision) => {
        mcpApproval.updateMany.mockResolvedValue({ count: 1 });
        mcpApproval.findFirst.mockResolvedValue({ id: 'approval-4' });

        await runWithActionOrigin({ actorUserId: 'user-7', origin }, () =>
          service.resolve('approval-4', 'org-1', decision),
        );

        expect(mcpApproval.updateMany.mock.calls[0]?.[0]?.data).toMatchObject({
          resolvedByUserId: 'user-7',
          resolvedOrigin: origin,
        });
      },
    );

    it('requires approve scope before claiming a deferred publishing tool', async () => {
      mcpApproval.findFirst.mockResolvedValue({
        id: 'approval-publish',
        organizationId: 'org-1',
        status: 'PENDING',
        toolName: 'post_social_reply',
      });

      await expect(
        service.resolve('approval-publish', 'org-1', 'approve', undefined, {
          isApiKey: true,
          scopes: [ApiKeyScope.POSTS_PUBLISH],
        }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          code: 'API_KEY_PUBLISHING_SCOPE_REQUIRED',
          requiredScopes: [ApiKeyScope.POSTS_APPROVE],
        }),
      });

      expect(mcpApproval.updateMany).not.toHaveBeenCalled();
    });

    it('allows an approve-scoped key to claim a deferred publishing tool', async () => {
      mcpApproval.findFirst
        .mockResolvedValueOnce({
          id: 'approval-publish',
          organizationId: 'org-1',
          status: 'PENDING',
          toolName: 'create_scheduled_release',
        })
        .mockResolvedValueOnce({
          id: 'approval-publish',
          organizationId: 'org-1',
          status: 'APPROVED',
          toolName: 'create_scheduled_release',
        });
      mcpApproval.updateMany.mockResolvedValue({ count: 1 });

      await expect(
        service.resolve('approval-publish', 'org-1', 'approve', undefined, {
          isApiKey: true,
          scopes: [ApiKeyScope.POSTS_APPROVE],
        }),
      ).resolves.toMatchObject({ status: 'APPROVED' });
    });

    it('updates status to DECLINED when decision is decline', async () => {
      mcpApproval.updateMany.mockResolvedValue({ count: 1 });
      mcpApproval.findFirst.mockResolvedValue({
        id: 'approval-4',
        organizationId: 'org-1',
        status: 'DECLINED',
      });

      await service.resolve('approval-4', 'org-1', 'decline');

      expect(mcpApproval.updateMany).toHaveBeenCalledWith({
        where: expect.objectContaining({ id: 'approval-4', status: 'PENDING' }),
        data: expect.objectContaining({ status: 'DECLINED' }),
      });
    });

    it('does not include result key when result is undefined', async () => {
      mcpApproval.updateMany.mockResolvedValue({ count: 1 });
      mcpApproval.findFirst.mockResolvedValue({
        id: 'approval-5',
        organizationId: 'org-1',
        status: 'APPROVED',
      });

      await service.resolve('approval-5', 'org-1', 'approve');

      const updateCall = mcpApproval.updateMany.mock.calls[0][0] as {
        data: Record<string, unknown>;
      };
      expect(updateCall.data).not.toHaveProperty('result');
    });

    it('throws NotFoundException when approval not found or cross-org', async () => {
      mcpApproval.updateMany.mockResolvedValue({ count: 0 });
      mcpApproval.findFirst.mockResolvedValue(null);

      await expect(
        service.resolve('nonexistent', 'org-1', 'approve'),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws BadRequestException when the approval was already resolved (lost race)', async () => {
      // updateMany matched 0 rows because status was no longer PENDING, but the
      // row still exists for this org — i.e. a concurrent caller won the race.
      mcpApproval.updateMany.mockResolvedValue({ count: 0 });
      mcpApproval.findFirst.mockResolvedValue({
        id: 'approval-6',
        organizationId: 'org-1',
        status: 'APPROVED',
      });

      await expect(
        service.resolve('approval-6', 'org-1', 'approve'),
      ).rejects.toThrow(BadRequestException);

      // Critically, no second writer flipped the row a second time.
      expect(mcpApproval.updateMany).toHaveBeenCalledTimes(1);
    });
  });

  describe('attachResult', () => {
    it('writes result only to an APPROVED row scoped to the org', async () => {
      mcpApproval.updateMany.mockResolvedValue({ count: 1 });

      await service.attachResult('approval-7', 'org-1', { output: 42 });

      expect(mcpApproval.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'approval-7',
          organizationId: 'org-1',
          isDeleted: false,
          status: 'APPROVED',
          result: { equals: Prisma.DbNull },
        },
        data: { executedAt: expect.any(Date), result: { output: 42 } },
      });
    });
  });

  describe('findLinkScope', () => {
    const organization = { findFirst: vi.fn() };
    const brand = { findFirst: vi.fn() };
    const credential = { findFirst: vi.fn() };
    const postGroup = { findFirst: vi.fn() };
    const scoped = () =>
      new McpApprovalsService(
        asPrismaService({
          brand,
          credential,
          mcpApproval,
          organization,
          postGroup,
        }),
        mockLogger as LoggerService,
        mockNotificationsPublisher as ActivityRecorderService,
      );

    it('returns the organization and brand slugs for a brand-scoped call', async () => {
      organization.findFirst.mockResolvedValue({ slug: 'genfeedai' });
      brand.findFirst.mockResolvedValue({ slug: 'shayla' });

      await expect(
        scoped().findLinkScope({
          arguments: { brandId: 'brand-1' },
          organizationId: 'org-1',
        }),
      ).resolves.toEqual({
        brandSlug: 'shayla',
        organizationSlug: 'genfeedai',
      });
      expect(brand.findFirst).toHaveBeenCalledWith({
        select: { slug: true },
        where: { id: 'brand-1', isDeleted: false, organizationId: 'org-1' },
      });
    });

    it.each([
      [
        'its one release names',
        { release: { brandId: 'brand-b', targets: [] } },
      ],
      [
        'the account of its release belongs to',
        { release: { targets: [{ credentialId: 'cred-b' }] } },
      ],
      [
        'the first account of its batch belongs to',
        { releases: [{ targets: [{ credentialId: 'cred-b' }] }] },
      ],
      [
        'the release it changes belongs to',
        { action: 'resume', releaseId: 'release-b' },
      ],
    ])('links the brand %s (#15179)', async (_name, args) => {
      const inOrganization = (
        table: Record<string, string>,
        where: { id: string | { in: string[] }; organizationId: string },
      ) => {
        const id = typeof where.id === 'string' ? where.id : where.id.in[0];
        return where.organizationId === 'org-1' && table[id]
          ? { brandId: table[id] }
          : null;
      };
      organization.findFirst.mockResolvedValue({ slug: 'genfeedai' });
      credential.findFirst.mockImplementation(async ({ where }) =>
        inOrganization({ 'cred-b': 'brand-b' }, where),
      );
      postGroup.findFirst.mockImplementation(async ({ where }) =>
        inOrganization({ 'release-b': 'brand-b' }, where),
      );
      brand.findFirst.mockImplementation(async ({ where }) =>
        where.id === 'brand-b' && where.organizationId === 'org-1'
          ? { slug: 'second-brand' }
          : null,
      );

      await expect(
        scoped().findLinkScope({ arguments: args, organizationId: 'org-1' }),
      ).resolves.toEqual({
        brandSlug: 'second-brand',
        organizationSlug: 'genfeedai',
      });
      // Another organization naming the same ids learns nothing about them.
      await expect(
        scoped().findLinkScope({ arguments: args, organizationId: 'org-2' }),
      ).resolves.toMatchObject({ brandSlug: null });
    });

    it('leaves the brand slug empty when the call named no brand', async () => {
      organization.findFirst.mockResolvedValue({ slug: 'genfeedai' });

      await expect(
        scoped().findLinkScope({ arguments: {}, organizationId: 'org-1' }),
      ).resolves.toEqual({ brandSlug: null, organizationSlug: 'genfeedai' });
      expect(brand.findFirst).not.toHaveBeenCalled();
    });

    it('leaves the brand slug empty when the brand is outside the organization', async () => {
      organization.findFirst.mockResolvedValue({ slug: 'genfeedai' });
      brand.findFirst.mockResolvedValue(null);

      await expect(
        scoped().findLinkScope({
          arguments: { brandId: 'other-orgs-brand' },
          organizationId: 'org-1',
        }),
      ).resolves.toEqual({ brandSlug: null, organizationSlug: 'genfeedai' });
    });
  });

  describe('reading approvals', () => {
    const rows = [
      { id: 'mine', status: 'PENDING', userId: 'canonical-user' },
      { id: 'mine-done', status: 'APPROVED', userId: 'canonical-user' },
      { id: 'theirs', status: 'PENDING', userId: 'colleague' },
    ];
    type ApprovalWhere = { id?: string; status?: string; userId?: string };
    type MemberWhere = {
      isActive: boolean;
      isDeleted: boolean;
      organizationId: string;
      role: { is: { key: { in: string[] } } };
      userId: string;
    };
    const matching = ({ id, status, userId }: ApprovalWhere) =>
      rows.filter(
        (row) =>
          (id === undefined || row.id === id) &&
          (status === undefined || row.status === status) &&
          (userId === undefined || row.userId === userId),
      );
    const page = { limit: 20, page: 1 };
    let role: string;
    let reader: McpApprovalsService;

    beforeEach(() => {
      role = 'creator';
      mcpApproval.findMany.mockImplementation(async ({ where }) =>
        matching(where),
      );
      mcpApproval.findFirst.mockImplementation(
        async ({ where }) => matching(where)[0] ?? null,
      );
      mcpApproval.count.mockImplementation(
        async ({ where }) => matching(where).length,
      );
      reader = new McpApprovalsService(
        asPrismaService({
          mcpApproval,
          member: {
            findFirst: async ({ where }: { where: MemberWhere }) =>
              where.userId === 'canonical-user' &&
              where.organizationId === 'org-1' &&
              where.isActive &&
              !where.isDeleted &&
              where.role.is.key.in.includes(role)
                ? { id: 'member-1' }
                : null,
          },
        }),
        mockLogger as LoggerService,
        mockNotificationsPublisher as ActivityRecorderService,
      );
    });

    const list = async (user: AuthenticatedUser, status?: 'PENDING') => {
      const { docs, totalDocs } = await reader.findPageReadable('org-1', user, {
        ...page,
        ...(status ? { status } : {}),
      });
      return { ids: docs.map(({ id }) => id), totalDocs };
    };

    it.each(['creator', 'user', 'analytics', 'support'])(
      'shows a member with the %s role only the requests they made',
      async (memberRole) => {
        role = memberRole;

        expect(await list(actor)).toEqual({
          ids: ['mine', 'mine-done'],
          totalDocs: 2,
        });
        expect(await list(actor, 'PENDING')).toEqual({
          ids: ['mine'],
          totalDocs: 1,
        });
        expect(await reader.findReadable('mine', 'org-1', actor)).toMatchObject(
          { id: 'mine' },
        );
        await expect(
          reader.findReadable('theirs', 'org-1', actor),
        ).rejects.toThrow(NotFoundException);
      },
    );

    it.each(['owner', 'admin'])(
      'shows an %s, and their API key, every request',
      async (memberRole) => {
        role = memberRole;

        for (const user of [actor, { ...actor, isApiKey: true }]) {
          expect((await list(user)).ids).toEqual([
            'mine',
            'mine-done',
            'theirs',
          ]);
          expect(
            await reader.findReadable('theirs', 'org-1', user),
          ).toMatchObject({ id: 'theirs' });
        }
      },
    );

    it("shows an owner's key held to certain brands only its owner's requests", async () => {
      role = 'owner';

      expect(
        (await list({ ...actor, allowedBrandIds: ['brand-1'], isApiKey: true }))
          .ids,
      ).toEqual(['mine', 'mine-done']);
    });

    it('shows a platform administrator every request', async () => {
      expect((await list({ ...actor, isSuperAdmin: true })).totalDocs).toBe(3);
    });

    it('pages in SQL, newest first', async () => {
      mcpApproval.count.mockResolvedValue(45);

      const result = await reader.findPageReadable('org-1', actor, {
        limit: 20,
        page: 3,
      });

      expect(mcpApproval.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          skip: 40,
          take: 20,
        }),
      );
      expect(result).toMatchObject({
        hasNextPage: false,
        hasPrevPage: true,
        limit: 20,
        page: 3,
        totalDocs: 45,
        totalPages: 3,
      });
    });
  });
  it.each([0, 1])(
    'claims an approved execution atomically when %s rows match',
    async (count) => {
      mcpApproval.updateMany.mockResolvedValue({ count });
      expect(await service.claimExecution('approval-claim', 'org-1')).toBe(
        count === 1,
      );
      expect(mcpApproval.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'approval-claim',
          organizationId: 'org-1',
          isDeleted: false,
          status: 'APPROVED',
          executionClaimedAt: null,
          result: { equals: Prisma.DbNull },
        },
        data: { executionClaimedAt: expect.any(Date) },
      });
    },
  );
  describe('claimExecutionForActor', () => {
    it('lets the requester redeem an approval a reviewer granted', async () => {
      vi.spyOn(service, 'findOwned').mockResolvedValue({
        id: 'approval-claim',
        userId: 'requester',
      } as McpApproval);
      mcpApproval.updateMany.mockResolvedValue({ count: 1 });

      await expect(
        service.claimExecutionForActor(
          'approval-claim',
          'org-1',
          'requester',
          false,
        ),
      ).resolves.toBe(true);
    });

    it('lets a reviewer claim another member approval', async () => {
      vi.spyOn(service, 'findOwned').mockResolvedValue({
        id: 'approval-claim',
        userId: 'requester',
      } as McpApproval);
      mcpApproval.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.claimExecutionForActor(
          'approval-claim',
          'org-1',
          'admin',
          true,
        ),
      ).resolves.toBe(false);
    });

    it('refuses a member who neither asked nor reviews', async () => {
      vi.spyOn(service, 'findOwned').mockResolvedValue({
        id: 'approval-claim',
        userId: 'requester',
      } as McpApproval);

      await expect(
        service.claimExecutionForActor(
          'approval-claim',
          'org-1',
          'bystander',
          false,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(mcpApproval.updateMany).not.toHaveBeenCalled();
    });
  });
  describe('attachResultForActor', () => {
    beforeEach(() => {
      vi.spyOn(service, 'findOwned').mockResolvedValue({
        id: 'approval-result',
        userId: 'requester',
      } as McpApproval);
    });

    it('lets the requester record the outcome of a claimed run only', async () => {
      await service.attachResultForActor(
        'approval-result',
        'org-1',
        'requester',
        false,
        { ok: true },
      );

      expect(mcpApproval.updateMany).toHaveBeenCalledWith({
        data: { executedAt: expect.any(Date), result: { ok: true } },
        where: expect.objectContaining({
          executionClaimedAt: { not: null },
          id: 'approval-result',
          isDeleted: false,
          organizationId: 'org-1',
          result: { equals: Prisma.DbNull },
          status: 'APPROVED',
        }),
      });
    });

    it('lets a reviewer record any outcome of the organization', async () => {
      await service.attachResultForActor(
        'approval-result',
        'org-1',
        'admin',
        true,
        { ok: true },
      );

      expect(mcpApproval.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.not.objectContaining({
            executionClaimedAt: expect.anything(),
          }),
        }),
      );
    });

    it('refuses a member who neither asked nor reviews', async () => {
      await expect(
        service.attachResultForActor(
          'approval-result',
          'org-1',
          'bystander',
          false,
          { ok: true },
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(mcpApproval.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('replacePending', () => {
    const original: McpApproval = {
      id: 'old-approval',
      organizationId: 'org-1',
      userId: 'user-1',
      arguments: { count: 3 },
      toolName: 'generate_turbo_content',
      idempotencyKey: 'logical-write',
      pricingQuote: null,
      status: 'PENDING',
      result: null,
      resolvedAt: null,
      resolvedOrigin: null,
      resolvedByUserId: null,
      executedAt: null,
      executionClaimedAt: null,
      isDeleted: false,
      createdAt: new Date('2026-10-06T12:00:00.000Z'),
      updatedAt: new Date('2026-10-06T12:00:00.000Z'),
    };
    it('invalidates the original pending identity and creates fresh unconsumed consent inside the same transaction', async () => {
      const pending = { ...original, id: 'fresh-approval', status: 'PENDING' };
      mcpApproval.create.mockResolvedValue(pending);
      const result = await service.replacePending(original, {
        mcpApproval,
      } as unknown as Prisma.TransactionClient);
      expect(mcpApproval.updateMany).toHaveBeenCalledWith({
        where: {
          id: original.id,
          organizationId: 'org-1',
          userId: 'user-1',
          toolName: original.toolName,
          idempotencyKey: 'logical-write',
          isDeleted: false,
          arguments: { equals: { count: 3 } },
          status: 'PENDING',
        },
        data: {
          status: 'DECLINED',
          resolvedAt: expect.any(Date),
          result: { reason: 'superseded_by_fresh_preview' },
        },
      });
      expect(mcpApproval.create).toHaveBeenCalledWith({
        data: {
          organizationId: 'org-1',
          userId: 'user-1',
          toolName: original.toolName,
          arguments: { count: 3 },
          idempotencyKey: 'logical-write',
          status: 'PENDING',
        },
      });
      expect(result).toEqual(pending);
    });
    it('retains frozen pricing and logical identity when replacing a preview', async () => {
      const pricingQuote = testMcpApprovalPricing();
      await service.replacePending(
        { ...original, pricingQuote } as McpApproval,
        { mcpApproval } as unknown as Prisma.TransactionClient,
      );
      expect(mcpApproval.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          pricingQuote,
          arguments: original.arguments,
          idempotencyKey: original.idempotencyKey,
        }),
      });
    });
    it('cannot replace consent that another caller already resolved or changed', async () => {
      mcpApproval.updateMany.mockResolvedValueOnce({ count: 0 });
      await expect(
        service.replacePending(original, {
          mcpApproval,
        } as unknown as Prisma.TransactionClient),
      ).rejects.toThrow('already resolved');
      expect(mcpApproval.create).not.toHaveBeenCalled();
    });
  });
});
