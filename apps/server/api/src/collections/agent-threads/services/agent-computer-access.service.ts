import { findActorApiKey } from '@api/authorization/brand-access/actor-api-key.util';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { isDesktopSessionKey } from '@api/authorization/brand-access/mcp-session-brand-view.util';
import type { AgentMember } from '@api/collections/agent-threads/interfaces/agent-device.interface';
import { API_KEY_CONTENT_GENERATION_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { AgentThreadStatus, MemberRole } from '@genfeedai/contracts';
import { AGENT_DEVICE_ONLINE_MS } from '@genfeedai/contracts/constants';
import type { Prisma } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import { ForbiddenException, Injectable } from '@nestjs/common';

/** The login on the running computer must still have access, even if the
 * request came from another client or API key verification was cached. */
@Traced()
@Injectable()
export class AgentComputerAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly brands: BrandAccessService,
  ) {}

  async requireSession({
    userId,
    sessionId,
  }: {
    userId: string;
    sessionId?: string;
  }): Promise<void> {
    if (!sessionId || !(await this.hasSession(userId, { id: sessionId })))
      throw new ForbiddenException('Session expired.');
  }

  private async hasSession(
    userId: string,
    pairing: { id: string } | { desktopApiKeyId: string },
  ): Promise<boolean> {
    return Boolean(
      userId &&
        (await this.prisma.session.findFirst({
          where: { ...pairing, userId, expiresAt: { gt: new Date() } },
          select: { id: true },
        })),
    );
  }

  async threads(
    { organizationId, userId }: AgentMember,
    apiKeyId: string | null | undefined,
  ): Promise<Prisma.AgentThreadWhereInput | null> {
    if (!apiKeyId) return null;
    const key = await findActorApiKey(this.prisma, {
      apiKeyId,
      organizationId,
      userId,
    });
    if (
      !key?.expiresAt ||
      !isDesktopSessionKey(key.metadata) ||
      !API_KEY_CONTENT_GENERATION_SCOPES.some((scope) =>
        key.scopes.includes(scope),
      )
    )
      return null;
    if (!(await this.hasSession(userId, { desktopApiKeyId: apiKeyId })))
      return null;
    try {
      const { role, where } = await this.brands.resolve({
        organizationId,
        userId,
        apiKeyId,
        isApiKey: true,
        scopes: key.scopes,
      });
      if (
        role !== null &&
        ![
          MemberRole.ADMIN,
          MemberRole.OWNER,
          MemberRole.CREATOR,
          MemberRole.USER,
        ].includes(role)
      )
        return null;
      return scopedWhere(organizationId, {
        userId,
        status: { not: AgentThreadStatus.ARCHIVED },
        OR: [{ brandId: null }, { brand: { is: where } }],
      });
    } catch (error) {
      if (error instanceof ForbiddenException) return null;
      throw error;
    }
  }

  async requireThread(
    member: AgentMember,
    threadId: string,
    turnId?: string,
  ): Promise<string> {
    const { apiKeyId, organizationId, userId } = member;
    const scope = await this.threads(member, apiKeyId);
    if (
      !apiKeyId ||
      !scope ||
      !(await this.prisma.agentThread.findFirst({
        select: { id: true },
        where: scopedWhere(organizationId, {
          AND: [scope],
          id: threadId,
          ...(turnId
            ? {
                executionDevice: {
                  is: scopedWhere(organizationId, { userId }),
                },
                turnClaim: {
                  is: {
                    apiKeyId,
                    organizationId,
                    turnId,
                    deviceId: { not: null },
                    updatedAt: {
                      gt: new Date(Date.now() - AGENT_DEVICE_ONLINE_MS),
                    },
                    expiresAt: { gt: new Date() },
                  },
                },
              }
            : {}),
        }),
      }))
    )
      throw new ForbiddenException('Desktop turn access denied.');
    return apiKeyId;
  }
}

/** A prompt belongs only to a currently reporting, unstopped local turn. */
export function runningComputerTurn(
  organizationId: string,
  deviceId: string,
  apiKeyId: string,
): Prisma.AgentTurnClaimWhereInput {
  return {
    apiKeyId,
    deviceId,
    organizationId,
    expiresAt: { gt: new Date() },
    updatedAt: { gt: new Date(Date.now() - AGENT_DEVICE_ONLINE_MS) },
    stopRequestedAt: null,
    turnId: { not: null },
  };
}
