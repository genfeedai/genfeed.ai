import { findActorApiKey } from '@api/authorization/brand-access/actor-api-key.util';
import {
  isDesktopSessionKey,
  isMembershipBrandViewMcpSession,
} from '@api/authorization/brand-access/mcp-session-brand-view.util';
import { isSystemBrandPrincipal } from '@api/authorization/brand-access/system-brand-principal.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { resolveApiKeyEffectiveMemberRole } from '@api/helpers/utils/auth/api-key-role.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { isCloudDeployment } from '@genfeedai/config';
import { ApiKeyScope, MemberRole } from '@genfeedai/contracts';
import {
  MCP_CAN_SWITCH_ORGANIZATIONS_METADATA_KEY,
  readApiKeyAllowedBrandIds,
} from '@genfeedai/contracts/constants';
import { resolveMcpAccessModeForResource } from '@genfeedai/helpers/integrations/mcp-resource.helper';
import type { Prisma } from '@genfeedai/prisma';
import type { BrandLimit } from '@libs/prisma/brand-limit.context';
import { Traced } from '@libs/tracing/traced';
import { ForbiddenException, Injectable } from '@nestjs/common';

/** What a request returns: how a brand performed or gets published, or content. */
export type AssignedBrandsSurface = 'analytics' | 'content';

export interface BrandAccessActor {
  userId: string;
  organizationId: string;
  isApiKey?: boolean;
  apiKeyId?: string;
  scopes?: string[];
}

/** Members per query when a whole organization is listed, page after page. */
const MEMBER_PAGE_SIZE = 500;

@Traced()
@Injectable()
export class BrandAccessService {
  constructor(private readonly prisma: PrismaService) {}

  async resolve(
    actor: BrandAccessActor,
    tx: Prisma.TransactionClient = this.prisma,
  ) {
    const base: Prisma.BrandWhereInput = {
      organizationId: actor.organizationId,
      isDeleted: false,
    };
    if (!actor.organizationId || (isCloudDeployment() && !actor.userId)) {
      throw new ForbiddenException('Brand access denied');
    }
    if (isSystemBrandPrincipal(actor)) {
      return {
        where: base,
        role: MemberRole.OWNER,
        membershipRole: MemberRole.OWNER,
        brandKitGrantBrandId: undefined,
        hasBrandKitGrantAllBrands: false,
        brandIds: undefined,
        distributionBrandIds: undefined,
      };
    }
    if (
      !isCloudDeployment() &&
      !actor.scopes?.includes(ApiKeyScope.BRAND_KIT_WRITE)
    ) {
      const keyBrandIds = await this.readSelfHostedKeyBrandIds(actor, tx);
      return {
        where: {
          ...base,
          ...(keyBrandIds === undefined ? {} : { id: { in: keyBrandIds } }),
        },
        role: null,
        membershipRole: null,
        brandKitGrantBrandId: undefined,
        hasBrandKitGrantAllBrands: false,
        brandIds: keyBrandIds,
        distributionBrandIds: keyBrandIds,
      };
    }
    // A key limited to some brands (#9130) reaches only those, whatever its
    // owner's own membership allows.
    let keyBrandIds: string[] | undefined;
    let effectiveActor = actor;
    let isMembershipBrandView = false;
    let isDesktopSession = false;
    let brandKitGrantBrandId: string | undefined;
    let hasBrandKitGrantAllBrands = false;
    if (actor.isApiKey) {
      if (!actor.apiKeyId?.trim()) {
        throw new ForbiddenException('Brand access denied');
      }
      const key = await findActorApiKey(tx, actor);
      if (!key) throw new ForbiddenException('Brand access denied');
      keyBrandIds = readApiKeyAllowedBrandIds(key.metadata);
      isMembershipBrandView = isMembershipBrandViewMcpSession(key.metadata);
      isDesktopSession = isDesktopSessionKey(key.metadata);
      effectiveActor = {
        ...actor,
        scopes: (actor.scopes ?? []).filter((scope) =>
          key.scopes.includes(scope),
        ),
      };
      const metadata = key.metadata;
      if (
        effectiveActor.scopes?.includes(ApiKeyScope.BRAND_KIT_WRITE) &&
        isMembershipBrandView &&
        metadata &&
        typeof metadata === 'object' &&
        !Array.isArray(metadata) &&
        metadata.mcpAccessMode === 'standard' &&
        typeof metadata.resource === 'string' &&
        resolveMcpAccessModeForResource(metadata.resource) === 'standard'
      ) {
        if (
          keyBrandIds?.length === 1 &&
          metadata[MCP_CAN_SWITCH_ORGANIZATIONS_METADATA_KEY] !== true
        ) {
          brandKitGrantBrandId = keyBrandIds[0];
        } else if (keyBrandIds === undefined) {
          // Consent with no brand picked: every brand of the acting
          // organization, which may be another organization of the user on a
          // switchable session. The live membership read below still decides
          // the role and the brands reached there.
          hasBrandKitGrantAllBrands = true;
        }
      }
    }
    const member = await this.readMembership(actor, base, tx);
    const membershipRole = Object.values(MemberRole).find(
      (role) => role === member?.role?.key,
    );
    if (!member || !membershipRole) {
      throw new ForbiddenException('Brand access denied');
    }
    const role = resolveApiKeyEffectiveMemberRole(
      effectiveActor,
      membershipRole,
    );
    // The `admin` scope lives on the admin MCP endpoint only, so an owner or
    // admin connected through `/mcp`, the Claude connector or Genfeed Desktop
    // has no scope to lift their role. They still see every brand their live
    // membership allows: brand visibility follows the membership row, while
    // the role above stays capped.
    const isMembershipPrivileged =
      membershipRole === MemberRole.OWNER ||
      membershipRole === MemberRole.ADMIN;
    const privileged =
      role === MemberRole.OWNER ||
      role === MemberRole.ADMIN ||
      ((isMembershipBrandView || isDesktopSession) && isMembershipPrivileged);
    const memberBrandIds = privileged
      ? undefined
      : member.brands.map((brand) => brand.id);
    const brandIds =
      keyBrandIds === undefined
        ? memberBrandIds
        : keyBrandIds.filter(
            (brandId) =>
              memberBrandIds === undefined || memberBrandIds.includes(brandId),
          );
    return {
      where: {
        ...base,
        ...(brandIds === undefined ? {} : { id: { in: brandIds } }),
      },
      role,
      membershipRole,
      brandKitGrantBrandId,
      hasBrandKitGrantAllBrands,
      brandIds,
      // Membership decides here, not the role a key's scopes are capped to.
      distributionBrandIds:
        !isCloudDeployment() || isMembershipPrivileged ? keyBrandIds : brandIds,
      hasNoAssignedBrand: !isMembershipPrivileged && member.brands.length === 0,
      // A member uses characters and Library elements shared with their brands.
      // A key limited to some brands sees those brands only.
      reachesSharedCharacters: keyBrandIds === undefined,
    };
  }

  /** The live membership behind an actor, with the brands assigned to it. */
  private readMembership(
    actor: BrandAccessActor,
    liveBrands: Prisma.BrandWhereInput,
    tx: Prisma.TransactionClient,
  ) {
    return tx.member.findFirst({
      where: {
        userId: actor.userId,
        organizationId: actor.organizationId,
        isActive: true,
        isDeleted: false,
        organization: { is: { isDeleted: false } },
        role: { is: { isDeleted: false } },
      },
      select: {
        role: { select: { key: true } },
        brands: { where: liveBrands, select: { id: true } },
      },
    });
  }

  /**
   * The brands an actor may publish to and see analytics for; undefined means
   * every brand. Hosted only: owners and admins reach every brand, other
   * members the brands assigned to them, none when unassigned. An API key keeps
   * its own brand limit on top. Self-hosted ignores assignments.
   */
  async distributionBrandIds(
    actor: BrandAccessActor,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<string[] | undefined> {
    return (await this.resolve(actor, tx)).distributionBrandIds;
  }

  /**
   * The members of an organization who do not see content of one of its brands:
   * {@link assignedBrandLimit} for content, asked from the brand's side. So a
   * member without any brand is left as they are; change both together.
   */
  async membersOutsideBrand(
    organizationId: string,
    brandId: string,
  ): Promise<string[]> {
    if (!isCloudDeployment()) return [];
    const userIds: string[] = [];
    let afterId = '';
    for (;;) {
      const members: { id: string; userId: string }[] =
        await this.prisma.member.findMany({
          where: {
            id: { gt: afterId },
            organizationId,
            isActive: true,
            isDeleted: false,
            role: {
              is: { key: { notIn: [MemberRole.OWNER, MemberRole.ADMIN] } },
            },
            brands: {
              some: { organizationId, isDeleted: false },
              none: { id: brandId },
            },
          },
          orderBy: { id: 'asc' },
          select: { id: true, userId: true },
          take: MEMBER_PAGE_SIZE,
        });
      userIds.push(...members.map((member) => member.userId));
      afterId = members[MEMBER_PAGE_SIZE - 1]?.id ?? '';
      if (!afterId) return userIds;
    }
  }

  /**
   * The brands to hold an actor's request to, undefined for no limit. The one
   * place that decides what somebody without a brand gets: analytics and
   * publishing refuse them, content holds them only to their key's own limit. A
   * member who has brands is refused with a key that shares none of them.
   */
  async assignedBrandLimit(
    actor: BrandAccessActor,
    surface: AssignedBrandsSurface,
  ): Promise<BrandLimit | undefined> {
    const {
      distributionBrandIds,
      hasNoAssignedBrand,
      reachesSharedCharacters,
    } = await this.resolve(actor);
    if (!distributionBrandIds) {
      return undefined;
    }
    if (distributionBrandIds.length > 0) {
      return {
        brandIds: distributionBrandIds,
        ...(reachesSharedCharacters
          ? { sharedCharactersIn: actor.organizationId }
          : {}),
      };
    }
    if (surface === 'content' && hasNoAssignedBrand) {
      return undefined;
    }
    throw new ForbiddenException('No brand is assigned to you');
  }

  /** Refuses publishing to a brand outside {@link distributionBrandIds}. */
  async assertDistribution(
    actor: BrandAccessActor,
    brandId: string,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    const allowed = await this.distributionBrandIds(actor, tx);
    if (allowed && !allowed.includes(brandId)) {
      throw new ForbiddenException('Brand access denied');
    }
  }

  /** Self-hosted keys skip the membership read but keep their brand limit. */
  private async readSelfHostedKeyBrandIds(
    actor: BrandAccessActor,
    tx: Prisma.TransactionClient,
  ): Promise<string[] | undefined> {
    if (!actor.isApiKey) {
      return undefined;
    }
    if (!actor.apiKeyId?.trim()) {
      throw new ForbiddenException('Brand access denied');
    }
    const key =
      (await tx.apiKey.findFirst({
        where: {
          id: actor.apiKeyId,
          organizationId: actor.organizationId,
          isRevoked: false,
        },
        select: { metadata: true },
      })) ?? (await findActorApiKey(tx, actor));
    if (!key) {
      throw new ForbiddenException('Brand access denied');
    }
    return readApiKeyAllowedBrandIds(key.metadata);
  }

  async predicate(
    actor: BrandAccessActor,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<Prisma.BrandWhereInput> {
    return (await this.resolve(actor, tx)).where;
  }

  /**
   * The brands an actor can work in, oldest first. An actor with no access to
   * the organization has none.
   */
  async listAccessible(
    actor: BrandAccessActor,
  ): Promise<Array<{ id: string; label: string; slug: string }>> {
    let where: Prisma.BrandWhereInput;
    try {
      where = await this.predicate(actor);
    } catch (error) {
      if (error instanceof ForbiddenException) return [];
      throw error;
    }
    // sql-risk-audit: ignore unbounded-read -- One organization's brands, only those this actor may open; a cap would hide a brand they can pick.
    return this.prisma.brand.findMany({
      orderBy: { createdAt: 'asc' },
      select: { id: true, label: true, slug: true },
      where: {
        AND: [where],
        isDeleted: false,
        organizationId: actor.organizationId,
      },
    });
  }

  /**
   * The grant can borrow the live membership role for Brand Kit edits only.
   * An all-brands grant covers just the brands the acting organization's live
   * membership reaches; the brand lookup below enforces that.
   */
  async assertBrandKitEdit(actor: BrandAccessActor, brandId: string) {
    const access = await this.resolve(actor);
    const hasBrandKitGrant =
      access.brandKitGrantBrandId === brandId ||
      access.hasBrandKitGrantAllBrands;
    if (
      actor.isApiKey &&
      !hasBrandKitGrant &&
      !actor.scopes?.includes(ApiKeyScope.BRANDS_WRITE)
    ) {
      throw new ForbiddenException(
        'Brand Kit editing requires consent for this brand',
      );
    }
    if (
      !(await this.findAccessibleBrand(
        actor.organizationId,
        brandId,
        access.where,
        this.prisma,
      ))
    ) {
      throw new NotFoundException('Brand', brandId);
    }
    return { hasBrandKitGrant, membershipRole: access.membershipRole };
  }

  async assert(
    actor: BrandAccessActor,
    brandId: string,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    const where = await this.predicate(actor, tx);
    const brand = await this.findAccessibleBrand(
      actor.organizationId,
      brandId,
      where,
      tx,
    );
    if (!brand) throw new ForbiddenException('Brand access denied');
  }

  private findAccessibleBrand(
    organizationId: string,
    brandId: string,
    where: Prisma.BrandWhereInput,
    tx: Prisma.TransactionClient,
  ) {
    return tx.brand.findFirst({
      where: {
        organizationId,
        isDeleted: false,
        AND: [where, { id: brandId }],
      },
      select: { id: true },
    });
  }
}
