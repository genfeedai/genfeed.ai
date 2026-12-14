import { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import type {
  McpApprovalCardSession,
  McpApprovalCardSessionRequest,
} from '@api/collections/mcp-approvals/interfaces/mcp-approval-card-session.interface';
import { McpApprovalsService } from '@api/collections/mcp-approvals/services/mcp-approvals.service';
import {
  buildMcpOAuthSessionMetadata,
  readMcpOAuthSessionLineage,
} from '@api/oauth/mcp-oauth-session-metadata.util';
import { ActionOrigin, ApiKeyCategory } from '@genfeedai/contracts';
import { McpApprovalStatus } from '@genfeedai/prisma';
import { ForbiddenException, Injectable } from '@nestjs/common';

/** How long the MCP server may use a card session: one answer, then revoked. */
export const MCP_APPROVAL_CARD_SESSION_TTL_MS = 10 * 60 * 1000;

/** Marks a card session key, and the one approval it was minted for. */
export const MCP_APPROVAL_CARD_SESSION_METADATA_KEY = 'approvalCardFor';

/**
 * Card sessions (#13248): an approval card answered over HTTPS reaches the MCP
 * server without the member's bearer, so the MCP server asks for a short-lived
 * child of the member's MCP session key to run that one answer with. Every
 * check the session would get on a live request is made again here, and the
 * child is no wider than its parent: same member, organization, brands,
 * scopes and access mode.
 */
@Injectable()
export class McpApprovalCardSessionsService {
  constructor(
    private readonly apiKeysService: ApiKeysService,
    private readonly approvals: McpApprovalsService,
  ) {}

  async mint(
    request: McpApprovalCardSessionRequest,
    now: () => number = Date.now,
  ): Promise<McpApprovalCardSession> {
    const parent = await this.apiKeysService.findActiveById(
      request.parentApiKeyId,
    );
    if (
      !parent ||
      parent.userId !== request.userId ||
      !this.apiKeysService.isMcpOAuthSession(parent)
    ) {
      throw new ForbiddenException('This connection can no longer answer.');
    }
    const approval = await this.approvals.findOne({
      id: request.approvalId,
      isDeleted: false,
      status: McpApprovalStatus.PENDING,
      userId: request.userId,
    });
    if (!approval) {
      throw new ForbiddenException('This approval can no longer be answered.');
    }
    // The approval names its own organization; this throws unless the session
    // may act there right now, re-checking a switched organization's active
    // membership.
    await this.apiKeysService.resolveEffectiveOrganizationId(
      parent,
      approval.organizationId,
    );

    const lineage = readMcpOAuthSessionLineage(parent.metadata, parent.id);
    const resource = (parent.metadata as Record<string, unknown>).resource;
    // Same brand reach as a refresh would keep: deleted brands drop out.
    const brandReach = await this.apiKeysService.resolveRotationBrandReach(
      parent.organizationId,
      parent,
    );
    const expiresAt = new Date(now() + MCP_APPROVAL_CARD_SESSION_TTL_MS);
    const { apiKey, plainKey } = await this.apiKeysService.createWithKey(
      {
        ...brandReach,
        category: ApiKeyCategory.GENFEEDAI,
        description: 'Answers one MCP approval card, then is revoked',
        expiresAt: expiresAt.toISOString(),
        label: 'MCP approval card',
        metadata: {
          ...buildMcpOAuthSessionMetadata(
            typeof resource === 'string' ? resource : '',
            lineage,
          ),
          [MCP_APPROVAL_CARD_SESSION_METADATA_KEY]: approval.id,
        },
        organizationId: parent.organizationId,
        rateLimit: parent.rateLimit ?? undefined,
        scopes: parent.scopes,
        userId: parent.userId,
      },
      ActionOrigin.MCP,
    );
    return {
      expiresAt: expiresAt.toISOString(),
      key: plainKey,
      keyId: apiKey.id,
    };
  }

  /** Revoke a card session; any other key is left alone. */
  async revoke(keyId: string): Promise<void> {
    const key = await this.apiKeysService.findUnrevokedById(keyId);
    const metadata =
      key?.metadata && typeof key.metadata === 'object'
        ? (key.metadata as Record<string, unknown>)
        : {};
    if (
      !key ||
      typeof metadata[MCP_APPROVAL_CARD_SESSION_METADATA_KEY] !== 'string'
    ) {
      return;
    }
    await this.apiKeysService.revoke(keyId);
    await this.apiKeysService.invalidateVerificationCache(keyId);
  }
}
