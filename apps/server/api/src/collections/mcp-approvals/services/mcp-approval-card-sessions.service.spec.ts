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

interface CreatedKey {
  dto: Record<string, unknown> & { metadata: Record<string, unknown> };
  origin: ActionOrigin;
}

const PENDING_APPROVAL = { id: 'appr-1', organizationId: 'org-1' };

/**
 * In-memory stand-ins that answer like the real services: the approval is
 * found only for a pending, undeleted match of its id and member, and the
 * session may act only in the organizations it is given.
 */
function build(
  overrides: {
    parent?: Record<string, unknown> | null;
    approval?: { id: string; organizationId: string; userId?: string };
    isMcpSession?: boolean;
    sessionOrganizations?: string[];
  } = {},
) {
  const parent = overrides.parent === undefined ? parentKey : overrides.parent;
  const approval = {
    userId: 'user-1',
    ...(overrides.approval ?? PENDING_APPROVAL),
  };
  const sessionOrganizations = overrides.sessionOrganizations ?? ['org-1'];
  const created: CreatedKey[] = [];
  const keys = new Map<string, { id: string; metadata: unknown }>([
    ['key-parent', parentKey],
  ]);
  const revoked: string[] = [];
  const invalidated: string[] = [];

  const apiKeys = {
    createWithKey: vi.fn(
      async (dto: CreatedKey['dto'], origin: ActionOrigin) => {
        created.push({ dto, origin });
        return { apiKey: { id: 'key-child' }, plainKey: 'gf_live_child' };
      },
    ),
    findActiveById: vi.fn(async (id: string) =>
      id === 'key-parent' ? parent : null,
    ),
    findUnrevokedById: vi.fn(async (id: string) =>
      revoked.includes(id) ? null : (keys.get(id) ?? null),
    ),
    invalidateVerificationCache: vi.fn(async (id: string) => {
      invalidated.push(id);
    }),
    isMcpOAuthSession: vi.fn(() => overrides.isMcpSession ?? true),
    resolveEffectiveOrganizationId: vi.fn(
      async (_key: unknown, organizationId: string) => {
        if (!sessionOrganizations.includes(organizationId)) {
          throw new ForbiddenException(
            'This connection is limited to one organization',
          );
        }
        return organizationId;
      },
    ),
    resolveRotationBrandReach: vi.fn(async () => ({
      allowedBrandIds: ['brand-1'],
      defaultBrandId: 'brand-1',
    })),
    revoke: vi.fn(async (id: string) => {
      revoked.push(id);
    }),
  };
  const approvals = {
    findOne: vi.fn(async (query: Record<string, unknown>) =>
      query.id === approval.id &&
      query.isDeleted === false &&
      query.status === McpApprovalStatus.PENDING &&
      query.userId === approval.userId
        ? approval
        : null,
    ),
  };
  const service = new McpApprovalCardSessionsService(
    apiKeys as unknown as ApiKeysService,
    approvals as unknown as McpApprovalsService,
  );
  return { created, invalidated, keys, revoked, service };
}

const request = {
  approvalId: 'appr-1',
  parentApiKeyId: 'key-parent',
};

describe('McpApprovalCardSessionsService', () => {
  it('mints a ten-minute child no wider than the parent session', async () => {
    const { created, service } = build();

    await expect(service.mint(request, () => NOW)).resolves.toEqual({
      expiresAt: new Date(NOW + MCP_APPROVAL_CARD_SESSION_TTL_MS).toISOString(),
      key: 'gf_live_child',
      keyId: 'key-child',
    });

    expect(created).toHaveLength(1);
    const [{ dto, origin }] = created;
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
      "the approval is another member's",
      { approval: { ...PENDING_APPROVAL, userId: 'user-2' } },
    ],
    [
      'the approval is not the one asked for',
      { approval: { ...PENDING_APPROVAL, id: 'appr-2' } },
    ],
    [
      'the approval is in an organization the session may not act in',
      { approval: { ...PENDING_APPROVAL, organizationId: 'org-2' } },
    ],
  ])('refuses, minting nothing, when %s', async (_label, overrides) => {
    const { created, service } = build(overrides);

    await expect(service.mint(request, () => NOW)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(created).toEqual([]);
  });

  it('mints for an approval in another organization the session may act in', async () => {
    const { created, service } = build({
      approval: { ...PENDING_APPROVAL, organizationId: 'org-2' },
      sessionOrganizations: ['org-1', 'org-2'],
    });

    await expect(service.mint(request, () => NOW)).resolves.toMatchObject({
      keyId: 'key-child',
    });
    expect(created).toHaveLength(1);
  });

  it('revokes a card session and drops its cached verification', async () => {
    const { invalidated, keys, revoked, service } = build();
    keys.set('key-child', {
      id: 'key-child',
      metadata: { [MCP_APPROVAL_CARD_SESSION_METADATA_KEY]: 'appr-1' },
    });

    await service.revoke('key-child');

    expect(revoked).toEqual(['key-child']);
    expect(invalidated).toEqual(['key-child']);
  });

  it('never revokes a key that is not a card session', async () => {
    const { invalidated, revoked, service } = build();

    await service.revoke('key-parent');
    await service.revoke('key-unknown');

    expect(revoked).toEqual([]);
    expect(invalidated).toEqual([]);
  });
});
