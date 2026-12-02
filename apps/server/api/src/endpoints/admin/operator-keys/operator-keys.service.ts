import { platformOperatorUserWhere } from '@api/auth/shared/platform-operator.util';
import { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ApiKeyCategory, ApiKeyScope, MemberRole } from '@genfeedai/contracts';
import {
  OPERATOR_API_KEY_ACCESS_METADATA_KEY,
  OPERATOR_API_KEY_KIND,
} from '@genfeedai/contracts/constants';
import { Traced } from '@libs/tracing/traced';
import { ForbiddenException, Injectable } from '@nestjs/common';

const DAY_MS = 86_400_000;
const ORGANIZATION_ADMIN_ROLE_KEYS: ReadonlySet<string> = new Set([
  MemberRole.OWNER,
  MemberRole.ADMIN,
]);
const LAST_FOUR_PLACEHOLDER = '****';

export interface MintOperatorKeyInput {
  allowedIps?: string[];
  expiresInDays: number;
  label: string;
  organizationId: string;
  userId: string;
}

export interface OperatorKeySummary {
  access: 'read';
  allowedIps: string[];
  createdAt: string;
  expiresAt: string | null;
  id: string;
  isRevoked: boolean;
  label: string;
  lastFour: string;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
  organizationId: string;
  revokedAt: string | null;
}

export interface MintedOperatorKey extends OperatorKeySummary {
  /** Shown once. Only a hash is stored, so it cannot be read back. */
  key: string;
}

const OPERATOR_KEY_METADATA_FILTER = {
  equals: OPERATOR_API_KEY_KIND,
  path: ['kind'],
} as const;

/**
 * Revocable keys for headless agents (an automation, a bot) that cannot do a
 * browser OAuth consent. A platform superadmin mints one from a signed-in
 * session; the agent then connects to `/mcp/admin` with it as a bearer token.
 *
 * The key is an ordinary hashed API key with the `admin` scope and
 * `metadata.kind = operator`. `ApiKeyAuthGuard` holds it to the reviewed
 * operator routes and, while it is read-only, to reads. `AdminAccessGuard`
 * re-checks the owner's platform role on every call, so demoting the owner
 * ends the key as well as revoking it.
 */
@Traced()
@Injectable()
export class AdminOperatorKeysService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly apiKeysService: ApiKeysService,
  ) {}

  async mint(input: MintOperatorKeyInput): Promise<MintedOperatorKey> {
    await this.assertMayMint(input.userId, input.organizationId);

    const expiresAt = new Date(Date.now() + input.expiresInDays * DAY_MS);
    const { apiKey, plainKey } = await this.apiKeysService.createWithKey({
      allowedIps: input.allowedIps,
      category: ApiKeyCategory.GENFEEDAI,
      description: 'Operator key: read-only access to the admin MCP tools',
      expiresAt: expiresAt.toISOString(),
      label: input.label,
      metadata: {
        kind: OPERATOR_API_KEY_KIND,
        mintedByUserId: input.userId,
        [OPERATOR_API_KEY_ACCESS_METADATA_KEY]: 'read',
      },
      organizationId: input.organizationId,
      scopes: [ApiKeyScope.ADMIN],
      userId: input.userId,
    });

    return {
      access: 'read',
      allowedIps: apiKey.allowedIps ?? [],
      createdAt: new Date(apiKey.createdAt).toISOString(),
      expiresAt: expiresAt.toISOString(),
      id: apiKey.id,
      isRevoked: false,
      key: plainKey,
      label: apiKey.label,
      lastFour: apiKey.keyLastFour ?? LAST_FOUR_PLACEHOLDER,
      lastUsedAt: null,
      lastUsedIp: null,
      organizationId: input.organizationId,
      revokedAt: null,
    };
  }

  /** The caller's own operator keys in the organization they are signed in to. */
  async list(
    userId: string,
    organizationId: string,
  ): Promise<OperatorKeySummary[]> {
    const rows = await this.prisma.apiKey.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        allowedIps: true,
        createdAt: true,
        expiresAt: true,
        id: true,
        isRevoked: true,
        keyLastFour: true,
        label: true,
        lastUsedAt: true,
        lastUsedIp: true,
        organizationId: true,
        revokedAt: true,
      },
      take: 100,
      where: {
        metadata: OPERATOR_KEY_METADATA_FILTER,
        organizationId,
        userId,
      },
    });
    return rows.map((row) => ({
      access: 'read',
      allowedIps: row.allowedIps,
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt?.toISOString() ?? null,
      id: row.id,
      isRevoked: row.isRevoked,
      label: row.label,
      lastFour: row.keyLastFour ?? LAST_FOUR_PLACEHOLDER,
      lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
      lastUsedIp: row.lastUsedIp,
      organizationId: row.organizationId,
      revokedAt: row.revokedAt?.toISOString() ?? null,
    }));
  }

  /**
   * Revoking twice is not an error and keeps the first revocation time. The
   * next call with the key is refused: the key lookup skips revoked rows.
   */
  async revoke(
    id: string,
    userId: string,
    organizationId: string,
  ): Promise<void> {
    const key = await this.prisma.apiKey.findFirst({
      select: { id: true, isRevoked: true },
      where: {
        id,
        metadata: OPERATOR_KEY_METADATA_FILTER,
        organizationId,
        userId,
      },
    });
    if (!key) {
      throw new NotFoundException('Operator key', id);
    }
    if (key.isRevoked) {
      return;
    }
    // sql-risk-audit: ignore bulk-write-tenant-review -- the where names the key id, its organization and its owner, so at most the one row looked up above changes.
    await this.prisma.apiKey.updateMany({
      data: { isRevoked: true, revokedAt: new Date() },
      where: { id, isRevoked: false, organizationId, userId },
    });
  }

  /**
   * The same two facts the admin OAuth consent requires: a live platform
   * operator who owns or administers the organization the key is bound to
   * (the role the MCP server gives the key comes from that membership).
   */
  private async assertMayMint(
    userId: string,
    organizationId: string,
  ): Promise<void> {
    const operator = await this.prisma.user.findFirst({
      select: { id: true },
      where: platformOperatorUserWhere(userId),
    });
    const memberships = await this.prisma.member.findMany({
      select: { role: { select: { key: true } } },
      take: 10,
      where: { isActive: true, isDeleted: false, organizationId, userId },
    });
    const isOrganizationAdmin = memberships.some((member) =>
      ORGANIZATION_ADMIN_ROLE_KEYS.has(member.role.key),
    );
    if (!operator || !isOrganizationAdmin) {
      throw new ForbiddenException(
        'An operator key is for platform superadmins who own or administer the organization it is bound to',
      );
    }
  }
}
