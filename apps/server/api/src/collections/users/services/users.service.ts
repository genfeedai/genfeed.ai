import { scheduleYoutubeDataDeletion } from '@api/collections/credentials/utils/youtube-data-deletion-schedule.util';
import type { AdminUpdateUserProfileDto } from '@api/collections/users/dto/admin-update-user-profile.dto';
import { CreateUserDto } from '@api/collections/users/dto/create-user.dto';
import { UpdateUserDto } from '@api/collections/users/dto/update-user.dto';
import { lookupSignupIpLocation } from '@api/collections/users/utils/signup-ip-location.util';
import { runSerializableWithRetry } from '@api/collections/workflows/utils/serializable-retry.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  BaseService,
  type PrismaFindAllInput,
} from '@api/shared/services/base/base.service';
import type { AggregatePaginateResult } from '@api/types/aggregate-paginate-result';
import { MemberRole, PlatformRole } from '@genfeedai/contracts';
import type {
  ISignupAttribution,
  IUserSignupNetwork,
  PopulateOption,
} from '@genfeedai/contracts/interfaces';
import type { User } from '@genfeedai/prisma';
import type { AggregationOptions } from '@libs/interfaces/query.interface';
import { LoggerService } from '@libs/logger/logger.service';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { Traced } from '@libs/tracing/traced';
import { ConflictException, Injectable } from '@nestjs/common';

/**
 * Attribution is only accepted this long after the account was created, so a
 * later sign-in on a device holding stale attribution cannot rewrite it.
 */
export const SIGNUP_ATTRIBUTION_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

const USER_FIND_ALL_SELECT = {
  id: true,
  handle: true,
  firstName: true,
  lastName: true,
  name: true,
  email: true,
  avatar: true,
  createdAt: true,
  lastActiveAt: true,
  platformRole: true,
  banned: true,
  banReason: true,
  banExpires: true,
  deletionRequestedAt: true,
  isOnboardingCompleted: true,
  onboardingStartedAt: true,
  onboardingCompletedAt: true,
  onboardingType: true,
  onboardingStepsCompleted: true,
  settings: true,
};

@Traced()
@Injectable()
export class UsersService extends BaseService<
  User,
  CreateUserDto,
  UpdateUserDto
> {
  constructor(
    public readonly prisma: PrismaService,
    public readonly logger: LoggerService,
  ) {
    super(prisma, 'user', logger);
  }

  // Check all memberships, including workspaces other than the current one.
  // This records intent only: the system event sweep alerts the operator, who
  // rechecks ownership before deleting anything.
  async requestAccountDeletion(userId: string) {
    if (!userId) throw new ConflictException('Missing account');
    const blocked = await this.prisma.organization.findFirst({
      where: {
        isDeleted: false,
        OR: [
          { userId },
          {
            members: {
              some: {
                userId,
                isDeleted: false,
                role: { key: MemberRole.OWNER },
              },
            },
          },
        ],
        AND: [
          {
            members: {
              some: {
                userId: { not: userId },
                isDeleted: false,
                isActive: true,
                user: { isDeleted: false },
              },
            },
          },
          {
            members: {
              none: {
                userId: { not: userId },
                isDeleted: false,
                isActive: true,
                role: { key: MemberRole.OWNER },
                user: { isDeleted: false, deletionRequestedAt: null },
              },
            },
          },
        ],
      },
      select: { id: true },
    });
    if (blocked)
      throw new ConflictException(
        'Transfer ownership of shared workspaces before requesting deletion.',
      );
    const requestedAt = new Date();
    // Serializable: of two owners leaving at once, the second sees the first.
    await runSerializableWithRetry(this.prisma, async (tx) => {
      const { count } = await tx.user.updateMany({
        where: { id: userId, isDeleted: false, deletionRequestedAt: null },
        data: { deletionRequestedAt: requestedAt },
      });
      if (count === 0) return;
      // Workspaces nobody else uses end with the account. YouTube allows 7 days
      // from this request, so their channels do not wait for the operator.
      // sql-risk-audit: ignore unbounded-read -- one person's own workspaces; a cap would leave some of their channels without a deletion date
      const ending = await tx.organization.findMany({
        select: { id: true },
        where: {
          members: {
            none: {
              userId: { not: userId },
              isDeleted: false,
              isActive: true,
              user: { isDeleted: false, deletionRequestedAt: null },
            },
            some: { userId, isDeleted: false },
          },
        },
      });
      // The request runs in one workspace; each write names its own.
      for (const { id: organizationId } of ending)
        await runWithTenantContext({ organizationId }, () =>
          scheduleYoutubeDataDeletion(tx, { organizationId }, requestedAt),
        );
    });
    return { requested: true };
  }

  private withSafeFindAllSelect(input: PrismaFindAllInput): PrismaFindAllInput {
    if (input.select) {
      return input;
    }

    const { include, ...query } = input;
    return {
      ...query,
      select: {
        ...USER_FIND_ALL_SELECT,
        ...(include ?? {}),
      },
    };
  }

  async findAll(
    input: unknown,
    options: AggregationOptions,
    enableCache: boolean = true,
  ): Promise<AggregatePaginateResult<User>> {
    if (typeof input === 'object' && input !== null && !Array.isArray(input)) {
      return await super.findAll(
        this.withSafeFindAllSelect(input as PrismaFindAllInput),
        options,
        enableCache,
      );
    }

    return await super.findAll(input, options, enableCache);
  }

  async findOne(
    params: Record<string, unknown>,
    populate: PopulateOption[] = [{ path: 'settings' }],
  ): Promise<User | null> {
    return await super.findOne(params, populate);
  }

  /**
   * A self-hosted install has no staff domain and no migration that names its
   * operator, so its first real account becomes the platform superadmin. The
   * seeded local identity does not count. Serialised by an advisory lock so two
   * simultaneous first sign-ups cannot both qualify; an install that already has
   * a superadmin, or an older account, is left alone. Returns whether the
   * account was promoted.
   */
  async promoteFirstAccountToSuperAdmin(userId: string): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      // sql-risk-audit: ignore raw-sql-review -- advisory lock only: no table or tenant data is read, constant key, released at commit
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('platform-superadmin-bootstrap'))`;
      const account = await tx.user.findFirst({
        select: { createdAt: true },
        where: { id: userId, isDeleted: false },
      });
      if (!account) return false;

      const earlier = await tx.user.findFirst({
        select: { id: true },
        where: {
          id: { not: userId },
          isDefault: false,
          isDeleted: false,
          OR: [
            { platformRole: PlatformRole.SUPERADMIN },
            { createdAt: { lt: account.createdAt } },
          ],
        },
      });
      if (earlier) return false;

      await tx.user.update({
        data: { platformRole: PlatformRole.SUPERADMIN },
        where: { id: userId },
      });
      return true;
    });
  }

  async findSignupNetwork(userId: string): Promise<IUserSignupNetwork | null> {
    const user = await this.prisma.user.findFirst({
      select: { signupIpAddress: true },
      where: { id: userId, isDeleted: false },
    });
    if (!user) return null;

    const ipAddress = user.signupIpAddress;
    const location = ipAddress
      ? await lookupSignupIpLocation(ipAddress).catch(() => {
          this.logger.warn(
            'Signup IP location lookup unavailable',
            UsersService.name,
          );
          return null;
        })
      : null;

    return { id: userId, ipAddress, location };
  }

  async patch(
    id: string,
    updateUserDto: Partial<UpdateUserDto>,
  ): Promise<User> {
    return await super.patch(id, updateUserDto, [{ path: 'settings' }]);
  }

  async updateAdminProfile(
    id: string,
    profile: AdminUpdateUserProfileDto,
  ): Promise<void> {
    const firstName = profile.firstName.trim();
    const lastName = profile.lastName.trim();
    try {
      await this.prisma.user.update({
        data: {
          firstName,
          lastName,
          handle: profile.handle.trim(),
          name: [firstName, lastName].filter(Boolean).join(' '),
        },
        where: { id, isDeleted: false },
      });
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('This handle is already in use.');
      }
      throw error;
    }
  }

  async resetOnboarding(id: string): Promise<void> {
    await this.prisma.user.update({
      data: {
        isOnboardingCompleted: false,
        onboardingStartedAt: null,
        onboardingCompletedAt: null,
        onboardingType: null,
        onboardingStepsCompleted: [],
      },
      where: { id, isDeleted: false },
    });
  }

  /**
   * Record the first-touch acquisition source once. A repeat post, or one for
   * an account older than the attribution window, is a no-op.
   */
  async recordSignupAttribution(
    userId: string,
    attribution: ISignupAttribution,
  ): Promise<boolean> {
    const user = await this.prisma.user.findFirst({
      select: { createdAt: true },
      where: { id: userId, isDeleted: false },
    });

    if (
      !user ||
      Date.now() - user.createdAt.getTime() > SIGNUP_ATTRIBUTION_WINDOW_MS
    ) {
      return false;
    }

    const { count } = await this.prisma.userSignupAttribution.createMany({
      data: [
        {
          landingPath: attribution.landingPath,
          referrerDomain: attribution.referrerDomain,
          userId,
          utmCampaign: attribution.utmCampaign,
          utmContent: attribution.utmContent,
          utmMedium: attribution.utmMedium,
          utmSource: attribution.utmSource,
        },
      ],
      skipDuplicates: true,
    });

    return count > 0;
  }

  /**
   * Check if a user document has the isOnboardingCompleted field.
   */
  async hasOnboardingField(userId: string): Promise<boolean> {
    const doc = await this.prisma.user.findUnique({
      select: { id: true },
      where: { id: String(userId) },
    });
    return doc !== null;
  }
}
