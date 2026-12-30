import type { SignOutDeviceDto } from '@api/auth/dto/auth-device.dto';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { describeDevice } from '@api/auth/shared/device-description.util';
import { requireLiveSession } from '@api/auth/shared/live-session.util';
import { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { PushDevicesService } from '@api/services/notifications/push-devices/push-devices.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { DESKTOP_SESSION_API_KEY_KIND } from '@genfeedai/contracts/constants';
import type { ISignedInDevice } from '@genfeedai/contracts/interfaces';
import type { Prisma, Session } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

type DeviceSession = Pick<
  Session,
  | 'createdAt'
  | 'desktopApiKeyId'
  | 'expiresAt'
  | 'id'
  | 'updatedAt'
  | 'userAgent'
>;

/** Lists where a person is signed in, and signs those devices out. */
@Traced()
@Injectable()
export class AuthDevicesService {
  constructor(
    private readonly apiKeysService: ApiKeysService,
    private readonly logger: LoggerService,
    private readonly prisma: PrismaService,
    private readonly pushDevicesService: PushDevicesService,
  ) {}

  async list(user: User): Promise<ISignedInDevice[]> {
    const { sessionId, userId } = await requireLiveSession(this.prisma, user);
    const sessions = await this.findSessions(userId);
    return sessions
      .map((session) => ({
        ...describeDevice(session),
        id: session.id,
        isCurrent: session.id === sessionId,
        lastUsedAt: session.updatedAt.toISOString(),
        signedInAt: session.createdAt.toISOString(),
      }))
      .sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent));
  }

  async signOut(user: User, { deviceId }: SignOutDeviceDto): Promise<void> {
    const { sessionId, userId } = await requireLiveSession(this.prisma, user);
    if (deviceId === sessionId) {
      throw new BadRequestException('Use Sign out to leave this device.');
    }
    const sessions = await this.findSessions(userId);
    const target = sessions.find(({ id }) => id === deviceId);
    if (!target) {
      throw new NotFoundException({
        message: 'This device is already signed out.',
      });
    }
    await this.end(userId, [target]);
  }

  async signOutOthers(user: User): Promise<void> {
    const { sessionId, userId } = await requireLiveSession(this.prisma, user);
    const sessions = await this.findSessions(userId);
    await this.end(
      userId,
      sessions.filter(({ id }) => id !== sessionId),
    );
  }

  /**
   * Everything that can still act for the person. A desktop key outlives its
   * session, so a computer stays listed until the key is gone too. An
   * operator viewing as the person is not one of their devices.
   */
  private async findSessions(userId: string): Promise<DeviceSession[]> {
    const now = new Date();
    // sql-risk-audit: ignore unbounded-read -- one person's own sign-ins; a cap would leave some of them signed in after "Sign out all other devices"
    const sessions = await this.prisma.session.findMany({
      orderBy: { updatedAt: 'desc' },
      select: {
        createdAt: true,
        desktopApiKeyId: true,
        expiresAt: true,
        id: true,
        updatedAt: true,
        userAgent: true,
      },
      where: {
        impersonatedBy: null,
        OR: [{ expiresAt: { gt: now } }, { desktopApiKeyId: { not: null } }],
        userId,
      },
    });
    const expiredKeyIds = sessions.flatMap(({ desktopApiKeyId, expiresAt }) =>
      desktopApiKeyId && expiresAt <= now ? [desktopApiKeyId] : [],
    );
    if (!expiredKeyIds.length) return sessions;
    // sql-risk-audit: ignore unbounded-read -- bounded by the key ids of one person's own sign-ins
    // tenant-scope-ignore: a person's own computers, in every organization they signed in from.
    const liveKeys = await this.prisma.apiKey.findMany({
      select: { id: true },
      where: {
        ...this.desktopKeys(userId, expiredKeyIds),
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
    });
    const liveKeyIds = new Set(liveKeys.map(({ id }) => id));
    return sessions.filter(
      ({ desktopApiKeyId, expiresAt }) =>
        expiresAt > now ||
        (desktopApiKeyId !== null && liveKeyIds.has(desktopApiKeyId)),
    );
  }

  private desktopKeys(userId: string, ids: string[]) {
    return {
      id: { in: ids },
      isRevoked: false,
      metadata: { equals: DESKTOP_SESSION_API_KEY_KIND, path: ['kind'] },
      userId,
    } satisfies Prisma.ApiKeyWhereInput;
  }

  private async end(userId: string, sessions: DeviceSession[]): Promise<void> {
    if (!sessions.length) return;
    const where = this.desktopKeys(
      userId,
      sessions.flatMap(({ desktopApiKeyId }) => desktopApiKeyId ?? []),
    );
    // Nothing links a phone's notifications to its session, so they stop on
    // every phone. One that is still signed in turns them on again the next
    // time the app opens.
    if (sessions.some((session) => describeDevice(session).kind === 'phone')) {
      await this.pushDevicesService.stopForUser(userId);
    }
    const keys = await this.prisma.$transaction(async (tx) => {
      // sql-risk-audit: ignore unbounded-read -- bounded by the key ids of the sign-ins being ended
      // tenant-scope-ignore: a person's own computers, in every organization they signed in from.
      const revoked = await tx.apiKey.findMany({
        select: { id: true, organizationId: true },
        where,
      });
      // sql-risk-audit: ignore bulk-write-tenant-review -- Revokes only the caller's own desktop keys by id, in every organization they signed in from.
      // tenant-scope-ignore: a person's own computers, in every organization they signed in from.
      await tx.apiKey.updateMany({
        data: { isRevoked: true, revokedAt: new Date() },
        where,
      });
      // sql-risk-audit: ignore bulk-write-tenant-review -- Deletes only the caller's own sessions by id; the table has no tenant column.
      await tx.session.deleteMany({
        where: { id: { in: sessions.map(({ id }) => id) }, userId },
      });
      return revoked;
    });
    await Promise.all(
      keys.map(({ id, organizationId }) =>
        this.apiKeysService.invalidateRotationCaches(organizationId, id, id),
      ),
    );
    this.logger.log('Signed devices out', {
      count: sessions.length,
      service: AuthDevicesService.name,
      userId,
    });
  }
}
