import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import type { AgentThreadAccessService } from '@api/collections/agent-threads/services/agent-thread-access.service';
import { ReviewInboxService } from '@api/collections/review-inbox/services/review-inbox.service';
import type {
  RolesGuard,
  RolesGuardRequest,
} from '@api/helpers/guards/roles/roles.guard';
import { MemberRole } from '@genfeedai/contracts';
import { Prisma } from '@genfeedai/prisma';
import { asConfigService } from '@libs/config/config.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { ForbiddenException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const user: AuthenticatedUser = {
  brandId: 'brand-1',
  id: 'auth-user',
  organizationId: 'org-1',
  userId: 'user-1',
};

const ownerAccess = {
  brandIds: undefined,
  canApprovePosts: true,
  canResolveMcpApprovals: true,
  canResolveWorkflowGates: true,
};

function gateExecution(overrides: {
  id: string;
  brandId: string | null;
  strategyId?: string;
}) {
  return {
    createdAt: new Date('2026-10-01T00:00:00.000Z'),
    id: overrides.id,
    result: {
      metadata: {
        pendingApproval: {
          inputCaption: 'Launch day caption',
          inputMedia: 'https://cdn.example.com/a.png',
          nodeId: 'review-1',
          requestedAt: '2026-10-01T10:00:00.000Z',
          timeoutHours: 2,
        },
        ...(overrides.strategyId ? { strategyId: overrides.strategyId } : {}),
      },
    },
    workflow: {
      brandId: overrides.brandId,
      id: `wf-${overrides.id}`,
      label: 'Weekly posts',
    },
  };
}

describe('ReviewInboxService', () => {
  const prisma = {
    asset: { findMany: vi.fn() },
    brand: { findMany: vi.fn() },
    credential: { findMany: vi.fn() },
    mcpApproval: { findMany: vi.fn(), updateMany: vi.fn() },
    turboRunItem: { count: vi.fn() },
    workflowExecution: { findMany: vi.fn() },
  };
  const brandAccess = { resolve: vi.fn() };
  const rolesGuard = { assertRoles: vi.fn() };
  let service: ReviewInboxService;

  beforeEach(() => {
    vi.clearAllMocks();
    prisma.brand.findMany.mockResolvedValue([{ id: 'brand-1', label: 'Acme' }]);
    prisma.asset.findMany.mockResolvedValue([]);
    prisma.credential.findMany.mockResolvedValue([]);
    prisma.mcpApproval.findMany.mockResolvedValue([]);
    prisma.mcpApproval.updateMany.mockResolvedValue({ count: 0 });
    prisma.workflowExecution.findMany.mockResolvedValue([]);
    service = new ReviewInboxService(
      asPrismaService(prisma),
      brandAccess as unknown as BrandAccessService,
      rolesGuard as unknown as RolesGuard,
      asConfigService({ cdnUrl: 'https://cdn.example.com/' }),
      {} as unknown as AgentThreadAccessService,
    );
  });

  describe('countWaiting', () => {
    beforeEach(() => {
      prisma.turboRunItem.count.mockResolvedValue(3);
      prisma.workflowExecution.findMany.mockResolvedValue([
        gateExecution({ brandId: 'brand-1', id: 'run-1' }),
      ]);
    });

    it('adds the drafts waiting for a decision to the requests', async () => {
      await expect(
        service.countWaiting(
          { brandId: 'brand-1', organizationId: 'org-1' },
          ownerAccess,
        ),
      ).resolves.toBe(4);
      expect(prisma.turboRunItem.count).toHaveBeenCalledWith({
        where: {
          brandId: { in: ['brand-1'] },
          isDeleted: false,
          organizationId: 'org-1',
          reviewDecision: null,
          status: 'COMPLETED',
          turboRun: { is: { isDeleted: false } },
        },
      });
    });

    it('leaves out requests the viewer cannot decide', async () => {
      await expect(
        service.countWaiting(
          { organizationId: 'org-1' },
          {
            brandIds: ['brand-1'],
            canApprovePosts: false,
            canResolveMcpApprovals: false,
            canResolveWorkflowGates: false,
          },
        ),
      ).resolves.toBe(3);
    });
  });

  describe('resolveViewerAccess', () => {
    const ownScope = {
      brandId: undefined,
      isOrganizationOverride: false,
      organizationId: 'org-1',
    };

    it('lets creators resolve gates and approve posts, but not every MCP approval', async () => {
      rolesGuard.assertRoles.mockImplementation(
        async (_request: RolesGuardRequest, roles: MemberRole[]) => {
          if (roles.includes(MemberRole.CREATOR)) return true;
          throw new ForbiddenException();
        },
      );
      brandAccess.resolve.mockResolvedValue({ brandIds: ['brand-1'] });

      await expect(
        service.resolveViewerAccess(
          { user } as RolesGuardRequest & { user: AuthenticatedUser },
          ownScope,
        ),
      ).resolves.toEqual({
        actor: {
          apiKeyId: undefined,
          isApiKey: undefined,
          organizationId: 'org-1',
          scopes: undefined,
          userId: 'user-1',
        },
        brandIds: ['brand-1'],
        canApprovePosts: true,
        canResolveMcpApprovals: false,
        canResolveWorkflowGates: true,
      });
      expect(brandAccess.resolve).toHaveBeenCalledWith(
        expect.objectContaining({ organizationId: 'org-1', userId: 'user-1' }),
      );
    });

    it('resolves brand access in the override organization without the caller membership', async () => {
      rolesGuard.assertRoles.mockResolvedValue(true);

      await expect(
        service.resolveViewerAccess(
          { user } as RolesGuardRequest & { user: AuthenticatedUser },
          {
            brandId: undefined,
            isOrganizationOverride: true,
            organizationId: 'org-2',
          },
        ),
      ).resolves.toEqual({
        // A platform override has no member in the organization, so it has no
        // personal rows (agent questions) either.
        actor: undefined,
        brandIds: undefined,
        canApprovePosts: true,
        canResolveMcpApprovals: true,
        canResolveWorkflowGates: true,
      });
      expect(brandAccess.resolve).not.toHaveBeenCalled();
    });

    it('does not hide unexpected role lookup failures', async () => {
      rolesGuard.assertRoles.mockRejectedValue(new Error('db down'));
      brandAccess.resolve.mockResolvedValue({});

      await expect(
        service.resolveViewerAccess(
          { user } as RolesGuardRequest & { user: AuthenticatedUser },
          ownScope,
        ),
      ).rejects.toThrow('db down');
    });
  });

  describe('listPendingReviewGatesForMember', () => {
    it('lists only gates a creator may decide, inside their brands', async () => {
      brandAccess.resolve.mockResolvedValue({
        brandIds: ['brand-1'],
        role: MemberRole.CREATOR,
      });
      prisma.workflowExecution.findMany.mockResolvedValue([
        gateExecution({ brandId: 'brand-1', id: 'exec-1' }),
      ]);

      const items = await service.listPendingReviewGatesForMember({
        organizationId: 'org-1',
        userId: 'user-1',
      });

      expect(items.map((item) => item.id)).toEqual([
        'workflow_review_gate:exec-1:review-1',
      ]);
      expect(prisma.mcpApproval.findMany).not.toHaveBeenCalled();
      expect(
        prisma.workflowExecution.findMany.mock.calls[0][0].where.workflow.is.OR,
      ).toEqual([{ brandId: { in: ['brand-1'] } }, { brandId: null }]);
    });

    it('returns nothing to a member who cannot decide gates', async () => {
      brandAccess.resolve.mockResolvedValue({
        brandIds: [],
        role: MemberRole.ANALYTICS,
      });
      prisma.workflowExecution.findMany.mockResolvedValue([
        gateExecution({ brandId: null, id: 'exec-1' }),
      ]);

      await expect(
        service.listPendingReviewGatesForMember({
          organizationId: 'org-1',
          userId: 'user-1',
        }),
      ).resolves.toEqual([]);
    });
  });

  describe('listPending', () => {
    it('projects paused review gates with source, brand and expiry', async () => {
      prisma.workflowExecution.findMany.mockResolvedValue([
        gateExecution({ brandId: 'brand-1', id: 'exec-1', strategyId: 's-1' }),
        gateExecution({ brandId: null, id: 'exec-2' }),
        { ...gateExecution({ brandId: null, id: 'exec-3' }), result: {} },
      ]);

      const items = await service.listPending(
        { organizationId: 'org-1' },
        ownerAccess,
      );

      expect(items).toHaveLength(2);
      expect(items[0]).toMatchObject({
        brandId: 'brand-1',
        brandLabel: 'Acme',
        executionId: 'exec-1',
        expiresAt: '2026-10-01T12:00:00.000Z',
        id: 'workflow_review_gate:exec-1:review-1',
        isResolvable: true,
        kind: 'workflow_review_gate',
        preview: {
          caption: 'Launch day caption',
          mediaUrl: 'https://cdn.example.com/a.png',
        },
        reasons: [],
        source: 'agent',
        sourceLabel: 'Weekly posts',
        status: 'pending',
        workflowId: 'wf-exec-1',
      });
      expect(items[1]).toMatchObject({
        brandId: null,
        brandLabel: null,
        source: 'workflow',
      });
      const where = prisma.workflowExecution.findMany.mock.calls[0][0].where;
      expect(where).toMatchObject({
        isDeleted: false,
        NOT: {
          result: {
            equals: Prisma.AnyNull,
            path: ['metadata', 'pendingApproval', 'nodeId'],
          },
        },
        organizationId: 'org-1',
        status: 'RUNNING',
      });
    });

    it('leaves out a gate that paused with nothing to look at, and does not count it', async () => {
      const empty = gateExecution({ brandId: 'brand-1', id: 'exec-empty' });
      Object.assign(empty.result.metadata.pendingApproval, {
        inputCaption: null,
        inputMedia: null,
      });
      prisma.workflowExecution.findMany.mockResolvedValue([
        empty,
        gateExecution({ brandId: 'brand-1', id: 'exec-1' }),
      ]);
      prisma.turboRunItem.count.mockResolvedValue(0);

      const items = await service.listPending(
        { organizationId: 'org-1' },
        ownerAccess,
      );

      expect(items.map((item) => item.executionId)).toEqual(['exec-1']);
      await expect(
        service.countWaiting({ organizationId: 'org-1' }, ownerAccess),
      ).resolves.toBe(1);
    });

    it('hands over the whole text of a long piece', async () => {
      const article = `<p>${'A long paragraph. '.repeat(200)}</p><p>The end.</p>`;
      const execution = gateExecution({ brandId: 'brand-1', id: 'exec-1' });
      execution.result.metadata.pendingApproval.inputCaption = article;
      prisma.workflowExecution.findMany.mockResolvedValue([execution]);

      const [item] = await service.listPending(
        { organizationId: 'org-1' },
        ownerAccess,
      );

      expect(item?.preview.caption).toBe(article);
    });

    it('lists pending MCP approvals for owners and admins without opaque ids', async () => {
      prisma.mcpApproval.findMany.mockResolvedValue([
        {
          arguments: {
            accessToken: 'secret-value',
            brandId: 'brand-1',
            caption: 'Hello world',
            platform: 'instagram',
          },
          createdAt: new Date('2026-10-02T00:00:00.000Z'),
          id: 'apr-1',
          pricingQuote: null,
          toolName: 'publish_post',
          user: {
            email: 'vincent@example.com',
            firstName: 'Vincent',
            lastName: null,
          },
        },
      ]);
      prisma.asset.findMany.mockResolvedValue([
        {
          cloudObjectKey: 'logos/logo-1',
          id: 'logo-1',
          parentBrandId: 'brand-1',
        },
      ]);

      const items = await service.listPending(
        { organizationId: 'org-1' },
        ownerAccess,
      );

      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({
        approvalId: 'apr-1',
        brandId: 'brand-1',
        brandLabel: 'Acme',
        brandLogoUrl: 'https://cdn.example.com/logos/logo-1',
        id: 'mcp_approval:apr-1',
        kind: 'mcp_approval',
        preview: { caption: 'Hello world', mediaUrl: null },
        requestedByLabel: 'Vincent',
        source: 'mcp_client',
        toolName: 'publish_post',
      });
      expect(items[0].actionSummary).toContain('Platform: instagram');
      expect(items[0].actionSummary).not.toContain('secret-value');
      expect(items[0].actionSummary).not.toContain('brand-1');
      expect(prisma.mcpApproval.findMany.mock.calls[0][0].where).toMatchObject({
        isDeleted: false,
        organizationId: 'org-1',
        status: 'PENDING',
      });
    });

    it('lists a scheduled week as one row that names how many posts it holds', async () => {
      prisma.mcpApproval.findMany.mockResolvedValue([
        {
          arguments: {
            releases: [
              { baseContent: 'First post of the week', brandId: 'brand-1' },
              { baseContent: 'Second post', brandId: 'brand-1' },
              { baseContent: 'Third post', brandId: 'brand-1' },
            ],
          },
          createdAt: new Date('2026-10-02T00:00:00.000Z'),
          id: 'apr-week',
          pricingQuote: null,
          toolName: 'create_scheduled_release',
          user: { email: null, firstName: 'Vincent', lastName: null },
        },
      ]);

      const items = await service.listPending(
        { organizationId: 'org-1' },
        ownerAccess,
      );

      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({
        actionTitle: 'Schedule 3 posts',
        batchCount: 3,
        brandId: 'brand-1',
        brandLabel: 'Acme',
        preview: { caption: 'First post of the week' },
      });
    });

    it('shows the text, brand, account and time of one scheduled post', async () => {
      prisma.credential.findMany.mockResolvedValue([
        {
          brandId: 'brand-1',
          externalHandle: '@acme',
          externalName: 'Acme',
          id: 'cred-own',
        },
      ]);
      prisma.mcpApproval.findMany.mockResolvedValue([
        {
          arguments: {
            confirmed: false,
            release: {
              baseContent: 'One post to read',
              scheduledDate: '2099-06-30T08:00:00.000Z',
              status: 'scheduled',
              targets: [{ credentialId: 'cred-own', platform: 'twitter' }],
              timezone: 'Europe/Malta',
              title: 'One post',
            },
          },
          createdAt: new Date('2026-10-02T00:00:00.000Z'),
          id: 'apr-one',
          pricingQuote: null,
          toolName: 'create_scheduled_release',
          user: { email: null, firstName: 'Vincent', lastName: null },
        },
      ]);

      const items = await service.listPending(
        { organizationId: 'org-1' },
        ownerAccess,
      );

      expect(items[0]).toMatchObject({
        actionTitle: 'Schedule 1 post',
        batchCount: null,
        brandId: 'brand-1',
        brandLabel: 'Acme',
        preview: { caption: 'One post to read' },
      });
      expect(items[0].actionDetails).toContain('@acme');
      expect(items[0].actionDetails).toContain(
        '30 Jun 2099, 10:00 (Europe/Malta)',
      );
      expect(items[0].actionSummary).not.toContain('Confirmed');
    });

    it('hides one scheduled post from a member who cannot see its brand or account', async () => {
      prisma.credential.findMany.mockResolvedValue([
        { brandId: 'brand-1', id: 'cred-own' },
        { brandId: 'brand-2', id: 'cred-other' },
      ]);
      const single = (id: string, release: Record<string, unknown>) => ({
        arguments: { release: { baseContent: id, ...release } },
        createdAt: new Date('2026-10-02T00:00:00.000Z'),
        id,
        pricingQuote: null,
        toolName: 'create_scheduled_release',
      });
      prisma.mcpApproval.findMany.mockResolvedValue([
        single('apr-other-brand', { brandId: 'brand-2' }),
        single('apr-other-account', {
          targets: [{ credentialId: 'cred-other' }],
        }),
        single('apr-own', {
          brandId: 'brand-1',
          targets: [{ credentialId: 'cred-own' }],
        }),
      ]);

      const items = await service.listPending(
        { organizationId: 'org-1' },
        { ...ownerAccess, brandIds: ['brand-1'] },
      );

      expect(items.map((item) => item.approvalId)).toEqual(['apr-own']);
    });

    it('closes stale pending approvals before listing', async () => {
      await service.listPending({ organizationId: 'org-1' }, ownerAccess);

      expect(prisma.mcpApproval.updateMany.mock.calls[0][0]).toMatchObject({
        data: { result: { reason: 'expired' }, status: 'DECLINED' },
        where: { organizationId: 'org-1', status: 'PENDING' },
      });
    });

    it('closes a scheduling request whose publish times have all passed instead of listing it', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-11-21T13:30:00.000Z'));
      try {
        const approval = (id: string, scheduledDate: string) => ({
          arguments: {
            release: {
              baseContent: `Post ${id}`,
              brandId: 'brand-1',
              scheduledDate,
              targets: [],
            },
          },
          createdAt: new Date('2026-11-21T10:00:00.000Z'),
          id,
          pricingQuote: null,
          toolName: 'create_scheduled_release',
          user: { email: null, firstName: 'Vincent', lastName: null },
        });
        prisma.mcpApproval.findMany.mockResolvedValue([
          approval('late', '2026-11-21T13:00:00.000Z'),
          approval('ahead', '2026-11-21T15:00:00.000Z'),
        ]);

        const items = await service.listPending(
          { organizationId: 'org-1' },
          ownerAccess,
        );

        expect(items.map((item) => item.approvalId)).toEqual(['ahead']);
        expect(prisma.mcpApproval.updateMany.mock.calls[1][0]).toMatchObject({
          data: { result: { reason: 'expired' }, status: 'DECLINED' },
          where: { id: { in: ['late'] }, organizationId: 'org-1' },
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it('lists for a creator only the posts an agent asks to schedule', async () => {
      await service.listPending(
        { organizationId: 'org-1' },
        { ...ownerAccess, canResolveMcpApprovals: false },
      );

      expect(prisma.mcpApproval.findMany.mock.calls[0][0].where).toMatchObject({
        toolName: 'create_scheduled_release',
      });
    });

    it('never lists MCP approvals for a plain member', async () => {
      await service.listPending(
        { organizationId: 'org-1' },
        {
          ...ownerAccess,
          canApprovePosts: false,
          canResolveMcpApprovals: false,
        },
      );

      expect(prisma.mcpApproval.findMany).not.toHaveBeenCalled();
    });

    it('keeps a brand-restricted member inside their brands', async () => {
      prisma.mcpApproval.findMany.mockResolvedValue([
        {
          arguments: { brandId: 'brand-2' },
          createdAt: new Date('2026-10-02T00:00:00.000Z'),
          id: 'apr-2',
          pricingQuote: null,
          toolName: 'publish_post',
        },
      ]);

      const items = await service.listPending(
        { brandId: 'brand-2', organizationId: 'org-1' },
        { ...ownerAccess, brandIds: ['brand-1'] },
      );

      expect(items).toEqual([]);
      const where = prisma.workflowExecution.findMany.mock.calls[0][0].where;
      expect(where.workflow.is.OR).toEqual([
        { brandId: { in: [] } },
        { brandId: null },
      ]);
    });

    it('hides a mixed-brand week from a member who cannot see all of its brands', async () => {
      prisma.credential.findMany.mockResolvedValue([
        { brandId: 'brand-1', id: 'cred-own' },
        { brandId: 'brand-2', id: 'cred-other' },
      ]);
      prisma.mcpApproval.findMany.mockResolvedValue([
        {
          arguments: {
            releases: [
              { baseContent: 'Own brand', brandId: 'brand-1' },
              { baseContent: 'Other brand', brandId: 'brand-2' },
            ],
          },
          createdAt: new Date('2026-10-02T00:00:00.000Z'),
          id: 'apr-mixed',
          pricingQuote: null,
          toolName: 'create_scheduled_release',
        },
        {
          arguments: {
            releases: [
              {
                baseContent: 'Own brand, other account',
                brandId: 'brand-1',
                targets: [{ credentialId: 'cred-other' }],
              },
            ],
          },
          createdAt: new Date('2026-10-02T01:00:00.000Z'),
          id: 'apr-other-account',
          pricingQuote: null,
          toolName: 'create_scheduled_release',
        },
        {
          arguments: {
            releases: [
              {
                baseContent: 'All own',
                brandId: 'brand-1',
                targets: [{ credentialId: 'cred-own' }],
              },
              { baseContent: 'All own too', brandId: 'brand-1' },
            ],
          },
          createdAt: new Date('2026-10-02T02:00:00.000Z'),
          id: 'apr-own',
          pricingQuote: null,
          toolName: 'create_scheduled_release',
        },
      ]);

      const items = await service.listPending(
        { organizationId: 'org-1' },
        { ...ownerAccess, brandIds: ['brand-1'] },
      );

      expect(items.map((item) => item.approvalId)).toEqual(['apr-own']);
    });

    it('sorts every source by request time', async () => {
      prisma.workflowExecution.findMany.mockResolvedValue([
        gateExecution({ brandId: null, id: 'exec-1' }),
      ]);
      prisma.mcpApproval.findMany.mockResolvedValue([
        {
          arguments: {},
          createdAt: new Date('2026-09-30T00:00:00.000Z'),
          id: 'apr-0',
          pricingQuote: null,
          toolName: 'publish_post',
        },
      ]);

      const items = await service.listPending(
        { organizationId: 'org-1' },
        ownerAccess,
      );

      expect(items.map((item) => item.id)).toEqual([
        'mcp_approval:apr-0',
        'workflow_review_gate:exec-1:review-1',
      ]);
    });
  });

  describe('requests naming YouTube', () => {
    const channels = [
      { id: 'channel-yt', platform: 'YOUTUBE' },
      { id: 'channel-ig', platform: 'INSTAGRAM' },
    ];
    const targets = {
      instagram: { credentialId: 'channel-ig', platform: 'instagram' },
      youtube: { credentialId: 'channel-yt', platform: 'youtube' },
      'youtube-channel': { credentialId: 'channel-yt' },
    };
    const pendingIds = async () => {
      prisma.credential.findMany.mockImplementation(
        async ({ where }: { where: { platform?: string } }) =>
          channels.filter(
            ({ platform }) => !where.platform || platform === where.platform,
          ),
      );
      prisma.mcpApproval.findMany.mockResolvedValue(
        Object.entries(targets).map(([id, target]) => ({
          arguments: {
            release: {
              brandId: 'brand-1',
              targets: [target],
              title: 'Launch',
            },
          },
          createdAt: new Date('2026-12-01T10:00:00.000Z'),
          id,
          pricingQuote: null,
          toolName: 'create_scheduled_release',
        })),
      );
      const items = await service.listPending(
        { organizationId: 'org-1' },
        ownerAccess,
      );
      return items.map((item) => item.id).sort();
    };

    it.each(OUTSIDE_CALLERS)('are left out for %s', async (_name, caller) => {
      expect(await runWithActionOrigin(caller, pendingIds)).toEqual([
        'mcp_approval:instagram',
      ]);
    });

    it.each(IN_APP_CALLERS)('are listed for %s', async (_name, caller) => {
      expect(await runWithActionOrigin(caller, pendingIds)).toEqual([
        'mcp_approval:instagram',
        'mcp_approval:youtube',
        'mcp_approval:youtube-channel',
      ]);
    });
  });
});
