import type {
  RegisterPushDeviceDto,
  UnregisterPushDeviceDto,
} from '@api/services/notifications/push-devices/dto/push-device.dto';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import type { NotificationDevice, Prisma } from '@genfeedai/prisma';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const MAX_ACTIVE_DEVICES_PER_USER = 25;

@Traced()
@Injectable()
export class PushDevicesService {
  constructor(private readonly prisma: PrismaService) {}

  async register(
    organizationId: string,
    userId: string,
    dto: RegisterPushDeviceDto,
  ): Promise<NotificationDevice> {
    const token = dto.token.trim();
    const now = new Date();
    // A token is one physical phone, so signing in on it ends delivery to
    // whoever used it before. Their sign-out may have failed offline.
    await this.stopInEveryOrganization({ token, userId: { not: userId } });
    // Revive a previously soft-deleted token for this tenant and user before upserting.
    await this.prisma.notificationDevice.updateMany({
      data: {
        isDeleted: false,
        lastSeenAt: now,
        platform: dto.platform,
      },
      where: {
        isDeleted: true,
        organizationId,
        token,
        userId,
      },
    });
    return this.prisma.notificationDevice.upsert({
      create: {
        isDeleted: false,
        lastSeenAt: now,
        organizationId,
        platform: dto.platform,
        token,
        userId,
      },
      update: {
        isDeleted: false,
        lastSeenAt: now,
        platform: dto.platform,
      },
      where: scopedWhere(organizationId, {
        organizationId_userId_token: {
          organizationId,
          token,
          userId,
        },
      }),
    });
  }

  /** Stops notifications on every phone of this person. */
  async stopForUser(userId: string): Promise<void> {
    await this.stopInEveryOrganization({ userId });
  }

  async unregister(
    organizationId: string,
    userId: string,
    dto: UnregisterPushDeviceDto,
  ): Promise<{ unregistered: boolean }> {
    const token = dto.token.trim();
    const result = await this.prisma.notificationDevice.updateMany({
      data: { isDeleted: true },
      where: scopedWhere(organizationId, { token, userId }),
    });
    return { unregistered: result.count > 0 };
  }

  async listActiveForUser(
    organizationId: string,
    userId: string,
  ): Promise<Pick<NotificationDevice, 'id' | 'platform' | 'token'>[]> {
    return this.prisma.notificationDevice.findMany({
      orderBy: { lastSeenAt: 'desc' },
      select: { id: true, platform: true, token: true },
      take: MAX_ACTIVE_DEVICES_PER_USER,
      where: scopedWhere(organizationId, { userId }),
    });
  }

  async softDeleteTokens(
    organizationId: string,
    userId: string,
    tokens: readonly string[],
  ): Promise<number> {
    const uniqueTokens = [
      ...new Set(tokens.map((token) => token.trim()).filter(Boolean)),
    ];
    if (uniqueTokens.length === 0) {
      return 0;
    }
    const result = await this.prisma.notificationDevice.updateMany({
      data: { isDeleted: true },
      where: scopedWhere(organizationId, {
        token: { in: uniqueTokens },
        userId,
      }),
    });
    return result.count;
  }

  /**
   * A phone can be registered in organizations other than the request's.
   * Organization is a root model, so this read finds them, and each write then
   * runs inside the one organization it names.
   */
  private async stopInEveryOrganization(where: {
    token?: string;
    userId: Prisma.StringFilter | string;
  }): Promise<void> {
    // sql-risk-audit: ignore unbounded-read -- the organizations one person or one phone is registered in; a cap would leave notifications on in the rest
    const organizations = await this.prisma.organization.findMany({
      select: { id: true },
      where: { notificationDevices: { some: { ...where, isDeleted: false } } },
    });
    for (const { id: organizationId } of organizations) {
      await runWithTenantContext({ organizationId }, async () => {
        await this.prisma.notificationDevice.updateMany({
          data: { isDeleted: true },
          where: scopedWhere(organizationId, where),
        });
      });
    }
  }
}
