import {
  resolveEffectiveSeatsLimit,
  UNLIMITED_SEATS_FAIR_USE_CEILING,
} from '@api/collections/organization-settings/utils/seat-policy.util';
import { UserAccessCacheService } from '@api/common/services/user-access-cache.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { isCloudDeployment } from '@genfeedai/config';
import { MemberRole, SubscriptionTier } from '@genfeedai/contracts';
import { getTenantContext } from '@libs/prisma/tenant-context';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { excessSeats } from './seat-retention.util';

@Traced()
@Injectable()
export class SeatRetentionService {
  constructor(
    @Inject(PrismaService)
    private readonly prisma: Pick<PrismaService, '$transaction'>,
    @Inject(UserAccessCacheService)
    private readonly access: Pick<UserAccessCacheService, 'invalidateAll'>,
  ) {}
  async scheduled(
    organizationId: string,
    userId: string,
    choice?: { memberIds: string[]; effectiveAt: string },
  ) {
    if (!isCloudDeployment()) return null;
    const requestOrganizationId = getTenantContext()?.organizationId;
    if (
      !organizationId ||
      !userId ||
      (requestOrganizationId && requestOrganizationId !== organizationId)
    )
      throw new ForbiddenException();
    return this.prisma.$transaction(async (tx) => {
      const actor = await tx.member.findFirst({
        where: {
          organizationId,
          userId,
          isActive: true,
          isDeleted: false,
          role: { key: MemberRole.OWNER },
        },
        select: { id: true },
      });
      if (!actor) throw new ForbiddenException();
      const subscription = await tx.subscription.findFirst({
        where: {
          organizationId,
          isDeleted: false,
          cancelAtPeriodEnd: true,
          currentPeriodEnd: { gt: new Date() },
        },
        orderBy: { updatedAt: 'desc' },
        select: {
          id: true,
          currentPeriodEnd: true,
          retentionEffectiveAt: true,
          retainedMemberIds: true,
        },
      });
      const effectiveAt = subscription?.currentPeriodEnd;
      if (!subscription || !effectiveAt) {
        if (choice) throw new ConflictException();
        return null;
      }
      const settings = await tx.organizationSetting.findUnique({
        where: { organizationId },
        select: { seatsLimit: true, subscriptionTier: true },
      });
      if (!settings) throw new ConflictException();
      const limit =
        resolveEffectiveSeatsLimit(
          SubscriptionTier.FREE,
          settings.seatsLimit,
        ) ?? 1;
      const previous = resolveEffectiveSeatsLimit(
        settings.subscriptionTier,
        settings.seatsLimit,
      );
      if (previous !== null && previous <= limit) return null;
      const members = await tx.member.findMany({
        where: { organizationId, isActive: true, isDeleted: false },
        take: UNLIMITED_SEATS_FAIR_USE_CEILING,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          role: { select: { key: true } },
          user: { select: { name: true, handle: true } },
        },
      });
      if (choice) {
        if (choice.effectiveAt !== effectiveAt.toISOString())
          throw new ConflictException();
        const selected = members.filter((m) => choice.memberIds.includes(m.id));
        if (
          selected.length !== choice.memberIds.length ||
          selected.length > limit ||
          (selected.length &&
            !selected.some((m) => m.role.key === MemberRole.OWNER))
        )
          throw new BadRequestException(
            'Select an active owner within seat capacity',
          );
        const result = await tx.subscription.updateMany({
          where: {
            organizationId,
            id: subscription.id,
            isDeleted: false,
            cancelAtPeriodEnd: true,
            currentPeriodEnd: { equals: effectiveAt, gt: new Date() },
          },
          data: {
            retainedMemberIds: choice.memberIds,
            retentionEffectiveAt: effectiveAt,
          },
        });
        if (!result.count) throw new ConflictException();
      }
      return {
        effectiveAt,
        limit,
        members,
        memberIds:
          choice?.memberIds ??
          (Number(subscription.retentionEffectiveAt) === effectiveAt.getTime()
            ? subscription.retainedMemberIds
            : []),
      };
    });
  }

  async apply(
    organizationId: string,
    tier: string,
    endedSubscriptionId?: string,
  ) {
    if (!isCloudDeployment() || !organizationId) throw new ForbiddenException();
    const suspended = await this.prisma.$transaction(async (tx) => {
      // sql-risk-audit: ignore raw-sql-review -- One unique tenant settings row, locked until tier and membership changes commit.
      const [settings] = await tx.$queryRaw<
        { subscriptionTier: string | null; seatsLimit: number }[]
      >`SELECT "subscriptionTier","seatsLimit" FROM "organization_settings" WHERE "organizationId"=${organizationId} FOR UPDATE`;
      if (!settings) throw new ConflictException();
      if (settings.subscriptionTier === tier) return [];
      await tx.organizationSetting.update({
        where: { organizationId },
        data: { subscriptionTier: tier },
      });
      const capacity = resolveEffectiveSeatsLimit(tier, settings.seatsLimit);
      const previous = resolveEffectiveSeatsLimit(
        settings.subscriptionTier,
        settings.seatsLimit,
      );
      if (capacity === null || (previous !== null && previous <= capacity))
        return [];
      const ended = endedSubscriptionId
        ? await tx.subscription.findFirst({
            where: {
              organizationId,
              id: endedSubscriptionId,
              isDeleted: true,
              status: 'CANCELLED',
            },
            select: {
              currentPeriodEnd: true,
              retentionEffectiveAt: true,
              retainedMemberIds: true,
            },
          })
        : null;
      const now = new Date();
      const scheduled =
        ended?.currentPeriodEnd &&
        ended.currentPeriodEnd <= now &&
        ended.retentionEffectiveAt
          ? {
              effectiveAt: ended.retentionEffectiveAt,
              memberIds: ended.retainedMemberIds,
            }
          : null;
      const active = await tx.member.findMany({
        where: { organizationId, isActive: true, isDeleted: false },
        take: UNLIMITED_SEATS_FAIR_USE_CEILING + 1,
        select: {
          id: true,
          userId: true,
          createdAt: true,
          role: { select: { key: true } },
        },
      });
      if (active.length > UNLIMITED_SEATS_FAIR_USE_CEILING)
        throw new ConflictException('Membership exceeds fair-use ceiling');
      const excess = excessSeats(
        active,
        settings.subscriptionTier,
        tier,
        settings.seatsLimit,
        ended?.currentPeriodEnd ?? now,
        scheduled,
      );
      if (excess.length)
        await tx.member.updateMany({
          where: {
            organizationId,
            id: { in: excess.map((m) => m.id) },
            isDeleted: false,
            isActive: true,
          },
          data: { isActive: false },
        });
      return excess;
    });
    await Promise.all(
      suspended.map((m) => this.access.invalidateAll(m.userId)),
    );
  }
}
