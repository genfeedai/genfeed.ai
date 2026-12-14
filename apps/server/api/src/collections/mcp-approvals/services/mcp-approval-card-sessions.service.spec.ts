import type { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import {
  MCP_APPROVAL_CARD_SESSION_METADATA_KEY,
  MCP_APPROVAL_CARD_SESSION_TTL_MS,
  McpApprovalCardSessionsService,
} from '@api/collections/mcp-approvals/services/mcp-approval-card-sessions.service';
import type { McpApprovalsService } from '@api/collections/mcp-approvals/services/mcp-approvals.service';
import { ActionOrigin } from '@genfeedai/contracts';
import { MCP_OAUTH_SESSION_KIND } from '@genfeedai/contracts/constants';
import { McpApprovalStatus } from '@genfeedai/prisma';
import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

const NOW = Date.UTC(2026, 11, 14, 12, 0, 0);

const parentKey = {
  defaultBrandId: 'brand-1',
  id: 'key-parent',
  metadata: {
    clientName: 'Claude',
    grantId: 'grant-1',
    kind: MCP_OAUTH_SESSION_KIND,
    mcpAccessMode: 'claude',
    resource: 'https://mcp.genfeed.ai/mcp',
  },
  organizationId: 'org-1',
  rateLimit: 120,
  scopes: ['mcp:actions'],
  userId: 'user-1',
};

function build(
  overrides: {
    parent?: Record<string, unknown> | null;
    approval?: { id: string; organizationId: string } | null;
    isMcpSession?: boolean;
  } = {},
) {
  const parent = overrides.parent === undefined ? parentKey : overrides.parent;
  const apiKeys = {
    createWithKey: vi.fn().mockResolvedValue({
      apiKey: { id: 'key-child' },
      plainKey: 'gf_live_child',
    }),
    findActiveById: vi.fn().mockResolvedValue(parent),
    findUnrevokedById: vi.fn(),
    invalidateVerificationCache: vi.fn().mockResolvedValue(undefined),
    isMcpOAuthSession: vi.fn().mockReturnValue(overrides.isMcpSession ?? true),
    resolveEffectiveOrganizationId: vi.fn().mockResolvedValue('org-1'),
    resolveRotationBrandReach: vi.fn().mockResolvedValue({
      allowedBrandIds: ['brand-1'],
      defaultBrandId: 'brand-1',
    }),
    revoke: vi.fn().mockResolvedValue(undefined),
  };
  const approvals = {
    findOne: vi
      .fn()
      .mockResolvedValue(
        overrides.approval === undefined
          ? { id: 'appr-1', organizationId: 'org-1' }
          : overrides.approval,
      ),
  };
  const service = new McpApprovalCardSessionsService(
    apiKeys as unknown as ApiKeysService,
    approvals as unknown as McpApprovalsService,
  );
  return { apiKeys, approvals, service };
}

const request = {
  approvalId: 'appr-1',
  parentApiKeyId: 'key-parent',
  userId: 'user-1',
};

describe('McpApprovalCardSessionsService', () => {
  it('mints a ten-minute child no wider than the parent session', async () => {
    const { apiKeys, approvals, service } = build();

    await expect(service.mint(request, () => NOW)).resolves.toEqual({
      expiresAt: new Date(NOW + MCP_APPROVAL_CARD_SESSION_TTL_MS).toISOString(),
      key: 'gf_live_child',
      keyId: 'key-child',
    });

    expect(approvals.findOne).toHaveBeenCalledWith({
      id: 'appr-1',
      isDeleted: false,
      status: McpApprovalStatus.PENDING,
      userId: 'user-1',
    });
    // The org check uses the approval's own organization.
    expect(apiKeys.resolveEffectiveOrganizationId).toHaveBeenCalledWith(
      parentKey,
      'org-1',
    );
    const [dto, origin] = apiKeys.createWithKey.mock.calls[0];
    expect(origin).toBe(ActionOrigin.MCP);
    expect(dto).toMatchObject({
      allowedBrandIds: ['brand-1'],
      defaultBrandId: 'brand-1',
      organizationId: 'org-1',
      rateLimit: 120,
      scopes: ['mcp:actions'],
      userId: 'user-1',
    });
    expect(dto.metadata).toMatchObject({
      [MCP_APPROVAL_CARD_SESSION_METADATA_KEY]: 'appr-1',
      clientName: 'Claude',
      grantId: 'grant-1',
      kind: MCP_OAUTH_SESSION_KIND,
      mcpAccessMode: 'claude',
    });
  });

  it.each([
    ['the session key is gone', { parent: null }],
    ['the key is not an MCP session', { isMcpSession: false }],
    [
      'the key belongs to someone else',
      { parent: { ...parentKey, userId: 'user-2' } },
    ],
    ['the approval is no longer pending for that member', { approval: null }],
  ])('refuses when %s', async (_label, overrides) => {
    const { apiKeys, service } = build(overrides);

    await expect(service.mint(request, () => NOW)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(apiKeys.createWithKey).not.toHaveBeenCalled();
  });

  it('refuses an approval in an organization the session may not act in', async () => {
    const { apiKeys, service } = build({
      approval: { id: 'appr-1', organizationId: 'org-2' },
    });
    apiKeys.resolveEffectiveOrganizationId.mockRejectedValue(
      new ForbiddenException('This connection is limited to one organization'),
    );

    await expect(service.mint(request, () => NOW)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(apiKeys.resolveEffectiveOrganizationId).toHaveBeenCalledWith(
      parentKey,
      'org-2',
    );
    expect(apiKeys.createWithKey).not.toHaveBeenCalled();
  });

  it('revokes a card session and drops its cached verification', async () => {
    const { apiKeys, service } = build();
    apiKeys.findUnrevokedById.mockResolvedValue({
      id: 'key-child',
      metadata: { [MCP_APPROVAL_CARD_SESSION_METADATA_KEY]: 'appr-1' },
    });

    await service.revoke('key-child');

    expect(apiKeys.revoke).toHaveBeenCalledWith('key-child');
    expect(apiKeys.invalidateVerificationCache).toHaveBeenCalledWith(
      'key-child',
    );
  });

  it('never revokes a key that is not a card session', async () => {
    const { apiKeys, service } = build();
    apiKeys.findUnrevokedById.mockResolvedValue(parentKey);

    await service.revoke('key-parent');

    expect(apiKeys.revoke).not.toHaveBeenCalled();
  });
});
