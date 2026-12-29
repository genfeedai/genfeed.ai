import type {
  RegisterPushDeviceDto,
  UnregisterPushDeviceDto,
} from '@api/services/notifications/push-devices/dto/push-device.dto';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import type { NotificationDevice } from '@genfeedai/prisma';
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
    // tenant-scope-ignore: a token is one physical phone, so signing in on it ends delivery to whoever used it before, in any organization. Their sign-out may have failed offline.
    await this.prisma.notificationDevice.updateMany({
      data: { isDeleted: true },
      where: { isDeleted: false, token, userId: { not: userId } },
    });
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
}
