import { createHash } from 'node:crypto';
import { BetterAuthGuard } from '@api/auth/better-auth/guards/better-auth.guard';
import { McpApprovalsController } from '@api/collections/mcp-approvals/controllers/mcp-approvals.controller';
import { McpApprovalPolicyService } from '@api/collections/mcp-approvals/services/mcp-approval-policy.service';
import { McpApprovalsService } from '@api/collections/mcp-approvals/services/mcp-approvals.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { ROLES_KEY } from '@api/helpers/decorators/roles/roles.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import {
  ActionOrigin,
  MCP_ACTION_ORIGIN_PROOF_HEADER,
  MemberRole,
} from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockUser = {
  id: 'user_123',
  brandId: testId('brand'),
  organizationId: 'org-abc',
  userId: 'user-xyz',
};

const SERVICE_KEY = 'mcp-service-key-for-tests';
const MCP_PROOF = createHash('sha256').update(SERVICE_KEY).digest('base64url');

const fakeApproval = {
  id: 'approval-1',
  status: 'PENDING',
  toolName: 'delete_file',
  arguments: { path: '/tmp/test.txt' },
  result: null,
  resolvedAt: null,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  organizationId: 'org-abc',
  userId: 'user-xyz',
  isDeleted: false,
  updatedAt: new Date('2026-01-01T00:00:00Z'),
};

describe('McpApprovalsController', () => {
  let controller: McpApprovalsController;

  const mockServiceMethods = {
    attachResultForActor: vi.fn(),
    claimExecutionForActor: vi.fn(),
    createPending: vi.fn(),
    findPageReadable: vi.fn(),
    findReadable: vi.fn(),
    findLinkScope: vi.fn(),
    findOne: vi.fn(),
    findOwned: vi.fn(),
    findStatusForActor: vi.fn(),
    findPricingForActor: vi.fn(),
    resolve: vi.fn(),
  };
  const mockPolicy = { isApprovalRequired: vi.fn() };
  const rolesGuard = { assertRoles: vi.fn() };

  beforeEach(async () => {
    vi.clearAllMocks();
    mockServiceMethods.findLinkScope.mockResolvedValue({
      brandSlug: 'shayla',
      organizationSlug: 'genfeedai',
    });

    const module: TestingModule = await Test.createTestingModule({
      controllers: [McpApprovalsController],
      providers: [
        { provide: McpApprovalsService, useValue: mockServiceMethods },
        { provide: McpApprovalPolicyService, useValue: mockPolicy },
        { provide: RolesGuard, useValue: rolesGuard },
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) =>
              key === 'GENFEEDAI_API_KEY' ? SERVICE_KEY : undefined,
          },
        },
        {
          provide: LoggerService,
          useValue: {
            debug: vi.fn(),
            error: vi.fn(),
            log: vi.fn(),
            warn: vi.fn(),
          },
        },
      ],
    })
      .overrideGuard(BetterAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<McpApprovalsController>(McpApprovalsController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('serializes only the authorized consent price and model without tariff evidence', async () => {
    mockServiceMethods.findPricingForActor.mockResolvedValue({
      id: 'approval-1',
      estimatedCredits: 2,
      modelKey: 'flux-schnell',
      quoteStatus: 'available',
      pricingQuote: { private: true },
      arguments: { secret: 'hidden' },
    });
    const result = await controller.pricing(mockUser as never, 'approval-1');
    expect(mockServiceMethods.findPricingForActor).toHaveBeenCalledWith(
      'approval-1',
      mockUser,
    );
    expect(result.data).toMatchObject({
      id: 'approval-1',
      attributes: {
        estimatedCredits: 2,
        modelKey: 'flux-schnell',
        quoteStatus: 'available',
      },
    });
    expect(JSON.stringify(result)).not.toContain('pricingQuote');
    expect(JSON.stringify(result)).not.toContain('hidden');
  });

  it("reports the connected member's effective approval policy", async () => {
    mockPolicy.isApprovalRequired.mockResolvedValue(false);
    const result = await controller.approvalPolicy(mockUser as never);
    expect(mockPolicy.isApprovalRequired).toHaveBeenCalledWith(
      'org-abc',
      'user-xyz',
    );
    expect(result).toEqual({ data: { isApprovalRequired: false } });
  });

  it('serializes only minimal status after scoped authorization', async () => {
    mockServiceMethods.findStatusForActor.mockResolvedValue(fakeApproval);
    const result = await controller.status(mockUser as never, 'approval-1');
    expect(mockServiceMethods.findStatusForActor).toHaveBeenCalledWith(
      'approval-1',
      mockUser,
    );
    expect(result.data).toMatchObject({
      id: 'approval-1',
      attributes: { status: 'PENDING', toolName: 'delete_file' },
    });
    const serialized = JSON.stringify(result);
    for (const field of [
      'arguments',
      'result',
      'organizationId',
      'userId',
      'isDeleted',
      'updatedAt',
    ]) {
      expect(serialized).not.toContain(`"${field}"`);
    }
    expect(serialized).not.toContain('/tmp/test.txt');
  });

  describe('POST /', () => {
    it('calls createPending and returns wrapped response shape', async () => {
      mockServiceMethods.createPending.mockResolvedValue(fakeApproval);

      const result = await controller.create(mockUser as never, {
        toolName: 'delete_file',
        arguments: { path: '/tmp/test.txt' },
      });

      expect(mockServiceMethods.createPending).toHaveBeenCalledWith(
        'org-abc',
        'user-xyz',
        'delete_file',
        { path: '/tmp/test.txt' },
        undefined,
      );
      expect(result).toEqual({
        data: expect.objectContaining({
          id: 'approval-1',
          status: 'PENDING',
          toolName: 'delete_file',
          arguments: { path: '/tmp/test.txt' },
          brandSlug: 'shayla',
          organizationSlug: 'genfeedai',
        }),
      });
    });
  });

  describe('POST / with isRecentRunIncluded (#13003)', () => {
    it('asks the service for a recent run of the same call', async () => {
      mockServiceMethods.createPending.mockResolvedValue(fakeApproval);

      await controller.create(mockUser as never, {
        arguments: { release: { title: 'Launch' } },
        isRecentRunIncluded: true,
        toolName: 'create_scheduled_release',
      });

      expect(mockServiceMethods.createPending).toHaveBeenCalledWith(
        'org-abc',
        'user-xyz',
        'create_scheduled_release',
        { release: { title: 'Launch' } },
        { isRecentRunIncluded: true },
      );
    });
  });

  describe('GET /', () => {
    const page = (docs: unknown[], totalDocs = docs.length) => ({
      docs,
      hasNextPage: false,
      hasPrevPage: false,
      limit: 20,
      nextPage: null,
      page: 1,
      pagingCounter: 1,
      prevPage: null,
      totalDocs,
      totalPages: Math.max(1, Math.ceil(totalDocs / 20)),
    });

    it('passes the page query and status filter to the service', async () => {
      mockServiceMethods.findPageReadable.mockResolvedValue(
        page([fakeApproval]),
      );
      const query = { limit: 20, page: 1, status: 'PENDING' };

      const result = await controller.findAll(
        mockUser as never,
        query as never,
      );

      expect(mockServiceMethods.findPageReadable).toHaveBeenCalledWith(
        'org-abc',
        mockUser,
        query,
      );
      expect(result.data).toHaveLength(1);
      expect(result.data[0]).toMatchObject({
        id: 'approval-1',
        status: 'PENDING',
      });
    });

    it('returns pagination links for the page', async () => {
      mockServiceMethods.findPageReadable.mockResolvedValue({
        ...page([], 45),
        hasNextPage: true,
        nextPage: 2,
        totalPages: 3,
      });

      const result = await controller.findAll(
        mockUser as never,
        {
          limit: 20,
          page: 1,
        } as never,
      );

      expect(result.links.pagination).toMatchObject({
        hasNext: true,
        limit: 20,
        page: 1,
        pages: 3,
        total: 45,
      });
    });

    it('maps multiple approvals to response shape', async () => {
      const second = {
        ...fakeApproval,
        id: 'approval-2',
        toolName: 'write_file',
      };
      mockServiceMethods.findPageReadable.mockResolvedValue(
        page([fakeApproval, second]),
      );

      const result = await controller.findAll(
        mockUser as never,
        {
          limit: 20,
          page: 1,
        } as never,
      );

      expect(result.data).toHaveLength(2);
      expect(result.data[1]).toMatchObject({
        id: 'approval-2',
        toolName: 'write_file',
      });
    });
  });

  describe('GET /:id', () => {
    it('returns single approval response shape', async () => {
      mockServiceMethods.findReadable.mockResolvedValue(fakeApproval);

      const result = await controller.findOne(mockUser as never, 'approval-1');

      expect(mockServiceMethods.findReadable).toHaveBeenCalledWith(
        'approval-1',
        'org-abc',
        mockUser,
      );
      expect(result).toEqual({
        data: expect.objectContaining({
          brandSlug: 'shayla',
          id: 'approval-1',
          organizationSlug: 'genfeedai',
        }),
      });
    });

    it('throws NotFoundException when approval not found', async () => {
      mockServiceMethods.findReadable.mockRejectedValue(
        new NotFoundException('MCP approval'),
      );

      await expect(
        controller.findOne(mockUser as never, 'nonexistent'),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('POST /:id/resolve', () => {
    beforeEach(() => {
      rolesGuard.assertRoles.mockResolvedValue(true);
      mockServiceMethods.findOwned.mockResolvedValue(fakeApproval);
    });

    it.each([
      ['create_scheduled_release', true],
      ['generate', false],
    ])('lets a creator resolve %s: %s', async (toolName, isAllowed) => {
      rolesGuard.assertRoles.mockRejectedValue(new Error('Roles - Forbidden'));
      const approval = { ...fakeApproval, toolName };
      mockServiceMethods.findOwned.mockResolvedValue(approval);
      mockServiceMethods.resolve.mockResolvedValue(approval);

      const answer = controller.resolve(
        mockUser as never,
        {} as never,
        'approval-1',
        { decision: 'approve' },
      );

      if (isAllowed) {
        await expect(answer).resolves.toMatchObject({ data: { toolName } });
      } else {
        await expect(answer).rejects.toThrow('Only an owner or admin');
        expect(mockServiceMethods.resolve).not.toHaveBeenCalled();
      }
    });

    it('keeps plain members off the route', () => {
      expect(
        Reflect.getMetadata(
          ROLES_KEY,
          McpApprovalsController.prototype.resolve,
        ),
      ).toEqual([MemberRole.OWNER, MemberRole.ADMIN, MemberRole.CREATOR]);
    });

    it('calls service.resolve with correct args and returns response', async () => {
      const resolved = {
        ...fakeApproval,
        status: 'APPROVED',
        resolvedAt: new Date(),
      };
      mockServiceMethods.resolve.mockResolvedValue(resolved);

      const result = await controller.resolve(
        mockUser as never,
        {} as never,
        'approval-1',
        {
          decision: 'approve',
          result: { ok: true },
        },
      );

      expect(mockServiceMethods.resolve).toHaveBeenCalledWith(
        'approval-1',
        'org-abc',
        'approve',
        { ok: true },
        expect.objectContaining({
          organizationId: 'org-abc',
          userId: 'user-xyz',
        }),
      );
      expect(result.data).toMatchObject({
        id: 'approval-1',
        status: 'APPROVED',
      });
    });

    it('propagates BadRequestException from service when already resolved', async () => {
      mockServiceMethods.resolve.mockRejectedValue(
        new BadRequestException('Approval already resolved'),
      );

      await expect(
        controller.resolve(mockUser as never, {} as never, 'approval-1', {
          decision: 'approve',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('refuses an approval made from an MCP session', async () => {
      await expect(
        controller.resolve(
          { ...mockUser, actionOrigin: ActionOrigin.MCP } as never,
          {} as never,
          'approval-1',
          { decision: 'approve' },
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it.each([
      [ActionOrigin.MCP, 'decline'],
      [ActionOrigin.UI, 'approve'],
      [undefined, 'approve'],
    ] as const)('lets a %s session %s', async (actionOrigin, decision) => {
      mockServiceMethods.resolve.mockResolvedValue({
        ...fakeApproval,
        status: decision === 'approve' ? 'APPROVED' : 'DECLINED',
        resolvedAt: new Date(),
      });

      const result = await controller.resolve(
        { ...mockUser, actionOrigin } as never,
        {} as never,
        'approval-1',
        { decision },
      );

      expect(result.data.status).toBe(
        decision === 'approve' ? 'APPROVED' : 'DECLINED',
      );
    });
  });

  describe('POST /:id/result', () => {
    const request = { body: {}, params: {} } as never;

    it('attaches result then returns the refreshed approval, org-scoped', async () => {
      rolesGuard.assertRoles.mockResolvedValue(true);
      const withResult = {
        ...fakeApproval,
        status: 'APPROVED',
        result: { output: 42 },
      };
      mockServiceMethods.attachResultForActor.mockResolvedValue(undefined);
      mockServiceMethods.findOne.mockResolvedValue(withResult);

      const result = await controller.attachResult(
        request,
        mockUser as never,
        'approval-1',
        { result: { output: 42 } },
      );

      expect(mockServiceMethods.attachResultForActor).toHaveBeenCalledWith(
        'approval-1',
        'org-abc',
        'user-xyz',
        true,
        { output: 42 },
      );
      expect(mockServiceMethods.findOne).toHaveBeenCalledWith({
        id: 'approval-1',
        organizationId: 'org-abc',
        isDeleted: false,
      });
      expect(result.data).toMatchObject({
        id: 'approval-1',
        result: { output: 42 },
      });
    });

    it('lets a requester below admin record the outcome of their own run', async () => {
      rolesGuard.assertRoles.mockRejectedValue(new Error('Roles - Forbidden'));
      mockServiceMethods.attachResultForActor.mockResolvedValue(undefined);
      mockServiceMethods.findOne.mockResolvedValue(fakeApproval);

      await controller.attachResult(request, mockUser as never, 'approval-1', {
        result: { output: 1 },
      });

      expect(mockServiceMethods.attachResultForActor).toHaveBeenCalledWith(
        'approval-1',
        'org-abc',
        'user-xyz',
        false,
        { output: 1 },
      );
    });

    it('throws NotFoundException when the approval is gone after the write', async () => {
      rolesGuard.assertRoles.mockResolvedValue(true);
      mockServiceMethods.attachResultForActor.mockResolvedValue(undefined);
      mockServiceMethods.findOne.mockResolvedValue(null);

      await expect(
        controller.attachResult(request, mockUser as never, 'missing', {
          result: {},
        }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('POST /:id/claim', () => {
    const request = { body: {}, params: {} } as never;

    it('lets an owner or admin claim any approval of the organization', async () => {
      rolesGuard.assertRoles.mockResolvedValue(true);
      mockServiceMethods.claimExecutionForActor.mockResolvedValue(true);

      const result = await controller.claim(
        request,
        mockUser as never,
        'approval-1',
      );

      expect(mockServiceMethods.claimExecutionForActor).toHaveBeenCalledWith(
        'approval-1',
        'org-abc',
        'user-xyz',
        true,
      );
      expect(result).toEqual({ data: { id: 'approval-1', isClaimed: true } });
    });

    it('falls back to requester-only redemption for other members', async () => {
      rolesGuard.assertRoles.mockRejectedValue(new Error('Roles - Forbidden'));
      mockServiceMethods.claimExecutionForActor.mockResolvedValue(false);

      const result = await controller.claim(
        request,
        mockUser as never,
        'approval-1',
      );

      expect(mockServiceMethods.claimExecutionForActor).toHaveBeenCalledWith(
        'approval-1',
        'org-abc',
        'user-xyz',
        false,
      );
      expect(result.data.isClaimed).toBe(false);
    });
  });

  describe('POST /:id/confirm', () => {
    const mcpRequest = (proof?: string) =>
      ({
        headers: proof ? { [MCP_ACTION_ORIGIN_PROOF_HEADER]: proof } : {},
      }) as never;

    it("approves the requester's own action when the MCP server relays the answer", async () => {
      rolesGuard.assertRoles.mockResolvedValue(true);
      mockServiceMethods.findOne.mockResolvedValue(fakeApproval);
      mockServiceMethods.resolve.mockResolvedValue({
        ...fakeApproval,
        status: 'APPROVED',
        resolvedAt: new Date(),
      });

      const result = await controller.confirm(
        { ...mockUser, actionOrigin: ActionOrigin.MCP } as never,
        mcpRequest(MCP_PROOF),
        'approval-1',
        { decision: 'approve' },
      );

      expect(result.data).toMatchObject({
        id: 'approval-1',
        status: 'APPROVED',
      });
    });

    it.each([
      ['no proof', undefined],
      ['a forged proof', 'not-the-mcp-server'],
    ])('refuses an answer with %s', async (_label, proof) => {
      mockServiceMethods.findOne.mockResolvedValue(fakeApproval);

      await expect(
        controller.confirm(mockUser as never, mcpRequest(proof), 'approval-1', {
          decision: 'approve',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it("refuses an answer to another member's action", async () => {
      mockServiceMethods.findOne.mockResolvedValue({
        ...fakeApproval,
        userId: 'someone-else',
      });

      await expect(
        controller.confirm(
          mockUser as never,
          mcpRequest(MCP_PROOF),
          'approval-1',
          {
            decision: 'approve',
          },
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    describe('a member who is not an owner or admin (#13003)', () => {
      const scheduling = (platform: string) => ({
        ...fakeApproval,
        arguments: {
          release: {
            scheduledDate: '2026-12-20T10:00:00.000Z',
            targets: [{ credentialId: 'credential-1', platform }],
          },
        },
        toolName: 'create_scheduled_release',
      });

      beforeEach(() => {
        rolesGuard.assertRoles.mockRejectedValue(
          new Error('Roles - Forbidden'),
        );
      });

      it('answers the review card of posts they asked to schedule', async () => {
        mockServiceMethods.findOne.mockResolvedValue(scheduling('linkedin'));
        mockServiceMethods.resolve.mockResolvedValue({
          ...scheduling('linkedin'),
          resolvedAt: new Date(),
          status: 'APPROVED',
        });

        const result = await controller.confirm(
          mockUser as never,
          mcpRequest(MCP_PROOF),
          'approval-1',
          { decision: 'approve' },
        );

        expect(result.data.status).toBe('APPROVED');
        expect(rolesGuard.assertRoles).not.toHaveBeenCalled();
      });

      it.each([
        ['posts scheduled to YouTube', scheduling('youtube')],
        ['any other action', fakeApproval],
      ])('cannot answer %s', async (_label, approval) => {
        mockServiceMethods.findOne.mockResolvedValue(approval);

        await expect(
          controller.confirm(
            mockUser as never,
            mcpRequest(MCP_PROOF),
            'approval-1',
            { decision: 'approve' },
          ),
        ).rejects.toThrow(ForbiddenException);
        expect(mockServiceMethods.resolve).not.toHaveBeenCalled();
      });
    });

    describe('posts left out of a batch (#13003)', () => {
      const batch = {
        ...fakeApproval,
        arguments: {
          releases: [
            { targets: [{ credentialId: 'c-1', platform: 'linkedin' }] },
            { targets: [{ credentialId: 'c-1', platform: 'linkedin' }] },
            { targets: [{ credentialId: 'c-1', platform: 'linkedin' }] },
          ],
        },
        toolName: 'create_scheduled_release',
      };
      const confirmBatch = (
        decision: 'approve' | 'decline',
        excludedIndexes: number[],
      ) =>
        controller.confirm(
          mockUser as never,
          mcpRequest(MCP_PROOF),
          'approval-1',
          { decision, excludedIndexes },
        );

      beforeEach(() => {
        mockServiceMethods.findOne.mockResolvedValue(batch);
        mockServiceMethods.resolve.mockResolvedValue({
          ...batch,
          resolvedAt: new Date(),
          status: 'APPROVED',
        });
      });

      it('records them, sorted, with the approve', async () => {
        await confirmBatch('approve', [2, 0]);

        expect(mockServiceMethods.resolve).toHaveBeenCalledWith(
          'approval-1',
          mockUser.organizationId,
          'approve',
          undefined,
          mockUser,
          undefined,
          [0, 2],
        );
      });

      it.each([
        ['a decline', 'decline', [1]],
        ['a post outside the batch', 'approve', [3]],
        ['the same post twice', 'approve', [1, 1]],
        ['every post', 'approve', [0, 1, 2]],
      ] as const)('refuses %s', async (_label, decision, indexes) => {
        await expect(confirmBatch(decision, [...indexes])).rejects.toThrow(
          BadRequestException,
        );
        expect(mockServiceMethods.resolve).not.toHaveBeenCalled();
      });

      it('refuses them on an action that is not a batch', async () => {
        rolesGuard.assertRoles.mockResolvedValue(true);
        mockServiceMethods.findOne.mockResolvedValue(fakeApproval);

        await expect(confirmBatch('approve', [0])).rejects.toThrow(
          BadRequestException,
        );
        expect(mockServiceMethods.resolve).not.toHaveBeenCalled();
      });
    });

    it('reports a missing approval', async () => {
      mockServiceMethods.findOne.mockResolvedValue(null);

      await expect(
        controller.confirm(
          mockUser as never,
          mcpRequest(MCP_PROOF),
          'approval-1',
          {
            decision: 'decline',
          },
        ),
      ).rejects.toThrow(NotFoundException);
    });
  });
});
