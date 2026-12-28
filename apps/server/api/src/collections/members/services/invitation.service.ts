import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { verifySeatAdmission } from '@api/collections/members/services/seat-admission';
import { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import { claimWarmupWorkspace } from '@api/endpoints/admin/warmup-accounts/warmup-workspace';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { buildPaginatedResult } from '@api/helpers/utils/paginated-result/paginated-result.util';
import { scopedWhere } from '@api/index';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { AggregatePaginateResult } from '@api/types/aggregate-paginate-result';
import { isCloudDeployment } from '@genfeedai/config';
import { APP_ROUTES, hasAllBrandAccess } from '@genfeedai/contracts/constants';
import type { InvitationStatus } from '@genfeedai/contracts/interfaces';
import {
  buildSystemEmailHtml,
  buildSystemEmailParagraph,
} from '@genfeedai/helpers';
import type { Invitation, Member, Prisma, User } from '@genfeedai/prisma';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { getBrandLimit } from '@libs/prisma/brand-limit.context';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ConflictException,
  GoneException,
  Injectable,
} from '@nestjs/common';

const NON_ALPHANUMERIC_RUNS_PATTERN = /[^a-z0-9]+/g;
const EDGE_HYPHENS_PATTERN = /^-+|-+$/g;
const TRAILING_SLASH_PATTERN = /\/$/;

const INVITATION_TOKEN_BYTES = 32;
const INVITATION_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_APP_URL = 'https://app.genfeed.ai';

export type InvitationAcceptanceOutcome =
  | 'accepted'
  | 'already-accepted'
  | 'expired'
  | 'invalid'
  | 'revoked';

export interface CreateInvitationInput {
  /** Brands the invitee can reach once they accept; the caller has validated them. */
  brandIds?: string[];
  email: string;
  organizationId: string;
  invitedByUserId: string;
  roleId?: string;
  defaultRoleKey?: 'member' | 'user';
  firstName?: string;
  lastName?: string;
  redirectUrl?: string;
  expiresAt?: Date;
  sendEmail?: boolean;
}

export interface InvitationView {
  id: string;
  brandIds: string[];
  email: string;
  firstName?: string;
  lastName?: string;
  organizationId: string;
  invitedByUserId: string;
  roleId: string;
  roleKey: string;
  status: InvitationStatus;
  redirectUrl?: string;
  expiresAt: Date;
  acceptedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface AcceptInvitationResult {
  invitation: InvitationView;
  memberId: string;
  organizationId: string;
  redirectUrl: string;
  userId: string;
}

type InvitationWithOrganization = Invitation & {
  organization?: { label: string } | null;
};

type InvitationTransaction = Prisma.TransactionClient;
type RoleAssignment = { roleId: string; roleKey: string };
type InvitationDeliveryRollback = Pick<
  Invitation,
  'expiresAt' | 'status' | 'tokenHash'
>;

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function generateInvitationToken(): string {
  return randomBytes(INVITATION_TOKEN_BYTES).toString('base64url');
}

function generateHandle(email: string): string {
  const base =
    email
      .split('@')[0]
      ?.toLowerCase()
      .replace(NON_ALPHANUMERIC_RUNS_PATTERN, '-')
      .replace(EDGE_HYPHENS_PATTERN, '')
      .slice(0, 24) || 'user';

  return `${base}-${randomUUID().slice(0, 8)}`;
}

function getInvitationStatus(
  invitation: Pick<
    Invitation,
    'acceptedAt' | 'expiresAt' | 'revokedAt' | 'status'
  >,
  now = new Date(),
): InvitationStatus {
  if (invitation.acceptedAt) {
    return 'accepted';
  }
  if (invitation.revokedAt) {
    return 'revoked';
  }
  if (invitation.expiresAt <= now) {
    return 'expired';
  }
  if (invitation.status === 'delivered') {
    return 'delivered';
  }
  if (invitation.status === 'delivery-failed') {
    return 'delivery-failed';
  }
  return 'pending';
}

function toInvitationView(invitation: Invitation): InvitationView {
  return {
    acceptedAt: invitation.acceptedAt,
    brandIds: invitation.brandIds,
    createdAt: invitation.createdAt,
    email: invitation.email,
    expiresAt: invitation.expiresAt,
    firstName: invitation.firstName ?? undefined,
    id: invitation.id,
    invitedByUserId: invitation.invitedByUserId,
    lastName: invitation.lastName ?? undefined,
    organizationId: invitation.organizationId,
    redirectUrl: invitation.redirectUrl ?? undefined,
    revokedAt: invitation.revokedAt,
    roleId: invitation.roleId,
    roleKey: invitation.roleKey ?? 'user',
    status: getInvitationStatus(invitation),
    updatedAt: invitation.updatedAt,
  };
}

@Traced()
@Injectable()
export class InvitationService {
  private readonly context = { service: InvitationService.name };

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly activityRecorder: ActivityRecorderService,
    private readonly logger: LoggerService,
    private readonly accessBootstrapCacheService: AccessBootstrapCacheService,
  ) {}

  async createInvitation(
    input: CreateInvitationInput,
  ): Promise<InvitationView> {
    const email = normalizeEmail(input.email);
    const role = await this.resolveRoleAssignment(
      input.roleId,
      input.defaultRoleKey ?? 'member',
    );

    const organization = await this.prisma.organization.findFirst({
      select: { id: true, label: true },
      where: { id: input.organizationId, isDeleted: false },
    });

    if (!organization) {
      throw new NotFoundException('Organization');
    }

    await this.assertNoActiveMember(email, input.organizationId);
    await this.assertInvitationGrantsBrand(
      input.organizationId,
      role.roleKey,
      input.brandIds ?? [],
      'Pick at least one brand for this role',
    );

    const token = generateInvitationToken();
    const tokenHash = hashToken(token);
    const expiresAt =
      input.expiresAt ?? new Date(Date.now() + INVITATION_EXPIRY_MS);

    const invitation = await this.prisma.$transaction(async (tx) => {
      // Serialise concurrent creates for one org + email: without the lock both
      // cancel-then-create runs read "no pending invitation" and each inserts one.
      const lockKey = `invitation:create:${input.organizationId}:${email}`;
      // sql-risk-audit: ignore raw-sql-review -- Takes a transaction-scoped advisory lock on a per-org-email key; no table, tenant data or index is read.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))::text`;

      await this.assertReplacesOwnInvitation(tx, input.organizationId, email);

      await tx.invitation.updateMany({
        data: { isDeleted: true, revokedAt: new Date(), status: 'canceled' },
        where: scopedWhere(input.organizationId, {
          acceptedAt: null,
          email,
          revokedAt: null,
        }),
      });

      return tx.invitation.create({
        data: {
          brandIds: [...new Set(input.brandIds ?? [])],
          email,
          expiresAt,
          firstName: input.firstName,
          invitedByUserId: input.invitedByUserId,
          lastName: input.lastName,
          organizationId: input.organizationId,
          redirectUrl: input.redirectUrl,
          roleId: role.roleId,
          roleKey: role.roleKey,
          status: 'pending',
          tokenHash,
        },
      });
    });

    if (input.sendEmail === false) {
      return toInvitationView(invitation);
    }

    return toInvitationView(
      await this.deliverInvitation({
        invitation: { ...invitation, organization },
        token,
      }),
    );
  }

  async getInvitation(
    invitationId: string,
    organizationId: string,
  ): Promise<InvitationView> {
    const invitation = await this.getInvitationForOrganization(
      invitationId,
      organizationId,
    );

    return toInvitationView(invitation);
  }

  async listInvitations(
    organizationId: string,
    status: InvitationStatus | undefined,
    paging: { limit: number; page: number },
  ): Promise<AggregatePaginateResult<InvitationView>> {
    const { limit, page } = paging;
    const where = scopedWhere(organizationId, {
      ...this.buildStatusWhere(status),
    });
    const [invitations, totalDocs] = await Promise.all([
      this.prisma.invitation.findMany({
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
        where,
      }),
      this.prisma.invitation.count({ where }),
    ]);

    return buildPaginatedResult(
      invitations.map(toInvitationView),
      totalDocs,
      page,
      limit,
    );
  }

  private buildStatusWhere(
    status: InvitationStatus | undefined,
  ): Pick<
    Prisma.InvitationWhereInput,
    'acceptedAt' | 'expiresAt' | 'revokedAt' | 'status'
  > {
    const now = new Date();

    switch (status) {
      case 'accepted':
        return { acceptedAt: { not: null } };
      case 'revoked':
        return { acceptedAt: null, revokedAt: { not: null } };
      case 'expired':
        return {
          acceptedAt: null,
          expiresAt: { lte: now },
          revokedAt: null,
        };
      case 'pending':
        return {
          acceptedAt: null,
          expiresAt: { gt: now },
          revokedAt: null,
          status: 'pending',
        };
      case 'delivered':
      case 'delivery-failed':
        return {
          acceptedAt: null,
          expiresAt: { gt: now },
          revokedAt: null,
          status,
        };
      default:
        return {};
    }
  }

  async revokeInvitation(
    invitationId: string,
    organizationId: string,
  ): Promise<InvitationView> {
    const invitation = await this.getInvitationToChange(
      invitationId,
      organizationId,
    );

    if (invitation.acceptedAt) {
      throw new ConflictException('Invitation has already been accepted');
    }
    if (invitation.revokedAt || invitation.isDeleted) {
      throw new GoneException('Invitation has already been revoked');
    }

    const revoked = await this.prisma.invitation.update({
      data: { revokedAt: new Date(), status: 'canceled' },
      where: scopedWhere(organizationId, { id: invitation.id }),
    });

    return toInvitationView(revoked);
  }

  async resendInvitation(input: {
    invitationId: string;
    organizationId: string;
    invitedByUserId: string;
    /** Brands for an invitation that grants none; the caller has validated them. */
    brandIds?: string[];
  }): Promise<InvitationView> {
    const invitation = await this.getInvitationToChange(
      input.invitationId,
      input.organizationId,
    );

    if (invitation.acceptedAt) {
      throw new ConflictException('Invitation has already been accepted');
    }

    if (invitation.revokedAt || invitation.isDeleted) {
      throw new GoneException('Invitation has already been revoked');
    }

    const organization = await this.prisma.organization.findFirst({
      select: { id: true, label: true },
      where: { id: input.organizationId, isDeleted: false },
    });

    if (!organization) {
      throw new NotFoundException('Organization');
    }

    const brandIds =
      invitation.brandIds.length > 0
        ? invitation.brandIds
        : (input.brandIds ?? []);
    await this.assertInvitationGrantsBrand(
      input.organizationId,
      invitation.roleKey,
      brandIds,
      'This invitation has no brand. Invite this person again and pick at least one.',
    );

    const token = generateInvitationToken();
    const tokenHash = hashToken(token);
    const expiresAt = new Date(Date.now() + INVITATION_EXPIRY_MS);
    const rotateResult = await this.prisma.invitation.updateMany({
      data: {
        brandIds,
        expiresAt,
        invitedByUserId: input.invitedByUserId,
        status: 'pending',
        tokenHash,
      },
      where: scopedWhere(input.organizationId, {
        acceptedAt: null,
        id: invitation.id,
        revokedAt: null,
        tokenHash: invitation.tokenHash,
      }),
    });

    if (rotateResult.count !== 1) {
      throw new GoneException('Invitation is no longer available');
    }

    const rotatedInvitation: InvitationWithOrganization = {
      ...invitation,
      brandIds,
      expiresAt,
      invitedByUserId: input.invitedByUserId,
      organization,
      status: 'pending',
      tokenHash,
    };

    return toInvitationView(
      await this.deliverInvitation({
        invitation: rotatedInvitation,
        rollback: {
          expiresAt: invitation.expiresAt,
          status: invitation.status,
          tokenHash: invitation.tokenHash,
        },
        token,
      }),
    );
  }

  async acceptInvitation(token: string): Promise<AcceptInvitationResult> {
    const normalizedToken = token.trim();
    if (!normalizedToken) {
      throw new BadRequestException('Invitation token is required');
    }
    const tokenHash = hashToken(normalizedToken);

    const result = await this.prisma.$transaction(async (tx) => {
      const invitation = await tx.invitation.findUnique({
        include: { organization: { select: { label: true } } },
        where: { tokenHash },
      });

      if (!invitation || invitation.isDeleted) {
        throw new NotFoundException('Invitation');
      }

      this.assertInvitationAcceptable(invitation);

      const consumeResult = await tx.invitation.updateMany({
        data: { acceptedAt: new Date(), status: 'accepted' },
        where: scopedWhere(invitation.organizationId, {
          acceptedAt: null,
          id: invitation.id,
          revokedAt: null,
        }),
      });

      if (consumeResult.count !== 1) {
        throw new GoneException('Invitation is no longer available');
      }

      const user = await this.findOrCreateAcceptedUser(tx, invitation);
      const member = await this.findOrCreateAcceptedMember(
        tx,
        invitation,
        user.id,
      );

      const warmupDestination = await claimWarmupWorkspace(
        tx,
        invitation.id,
        invitation.organizationId,
        user.id,
      );

      await verifySeatAdmission(tx, invitation.organizationId, member.id);

      const acceptedInvitation = await tx.invitation.update({
        data: { acceptedByUserId: user.id },
        where: scopedWhere(invitation.organizationId, { id: invitation.id }),
      });

      return {
        invitation: toInvitationView(acceptedInvitation),
        memberId: member.id,
        organizationId: invitation.organizationId,
        redirectUrl: warmupDestination
          ? this.buildWarmupRedirect(warmupDestination)
          : this.resolveRedirectUrl(invitation),
        userId: user.id,
      };
    });

    await this.accessBootstrapCacheService.invalidateForUser(result.userId);
    return result;
  }

  private buildWarmupRedirect(destination: string): string {
    const url = new URL(APP_ROUTES.LOGIN, this.getAppBaseUrl());
    url.searchParams.set('invitation', 'accepted');
    url.searchParams.set('callbackUrl', destination);
    return url.toString();
  }

  buildAcceptUrl(token: string): string {
    const url = new URL('/v1/accept-invitation', this.getApiBaseUrl());
    url.searchParams.set('token', token);
    return url.toString();
  }

  resolveFallbackRedirectUrl(organizationId: string): string {
    return this.resolveInvitationOutcomeRedirectUrl('accepted', organizationId);
  }

  resolveInvitationOutcomeRedirectUrl(
    outcome: InvitationAcceptanceOutcome,
    organizationId?: string,
  ): string {
    const url = new URL(APP_ROUTES.LOGIN, this.getAppBaseUrl());
    url.searchParams.set('invitation', outcome);
    if (organizationId) {
      url.searchParams.set('org', organizationId);
    }
    return url.toString();
  }

  /**
   * A hosted member outside the owner and admin roles reaches only the brands
   * they are given, so an invitation without one would join them to nothing.
   * An organization with no brand yet has none to give.
   */
  private async assertInvitationGrantsBrand(
    organizationId: string,
    roleKey: string | null,
    brandIds: string[],
    detail: string,
  ): Promise<void> {
    if (hasAllBrandAccess(roleKey) || !isCloudDeployment()) {
      return;
    }

    if (brandIds.length > 0) {
      const granted = await this.prisma.brand.findFirst({
        select: { id: true },
        where: scopedWhere(organizationId, { id: { in: brandIds } }),
      });
      if (granted) {
        return;
      }
    }

    const brand = await this.prisma.brand.findFirst({
      select: { id: true },
      where: scopedWhere(organizationId),
    });
    if (brand) {
      throw new BadRequestException({ detail, title: 'Brands required' });
    }
  }

  private async resolveRoleAssignment(
    roleId: string | undefined,
    defaultRoleKey: 'member' | 'user',
  ): Promise<RoleAssignment> {
    if (roleId) {
      const role = await this.prisma.role.findFirst({
        select: { id: true, key: true },
        where: { id: roleId, isDeleted: false },
      });
      if (!role) {
        throw new BadRequestException('Role not found');
      }
      return { roleId: role.id, roleKey: role.key };
    }

    const role =
      (await this.prisma.role.findFirst({
        select: { id: true, key: true },
        where: { isDeleted: false, key: defaultRoleKey },
      })) ??
      (await this.prisma.role.findFirst({
        select: { id: true, key: true },
        where: { isDeleted: false, key: 'user' },
      }));

    if (!role) {
      throw new BadRequestException('Default role not found');
    }

    return { roleId: role.id, roleKey: role.key };
  }

  private async assertNoActiveMember(
    email: string,
    organizationId: string,
  ): Promise<void> {
    const user = await this.prisma.user.findFirst({
      select: { id: true },
      where: { email, isDeleted: false },
    });

    if (!user) {
      return;
    }

    const member = await this.prisma.member.findFirst({
      select: { id: true },
      where: scopedWhere(organizationId, { isActive: true, userId: user.id }),
    });

    if (member) {
      throw new ConflictException(
        'User is already a member of this organization',
      );
    }
  }

  private async getInvitationForOrganization(
    invitationId: string,
    organizationId: string,
  ): Promise<Invitation> {
    const invitation = await this.prisma.invitation.findFirst({
      where: scopedWhere(organizationId, { id: invitationId }),
    });

    if (!invitation) {
      throw new NotFoundException('Invitation');
    }

    return invitation;
  }

  /**
   * A new invitation replaces the open one for the same person, so a caller
   * held to some brands may send it only if they could revoke that one.
   */
  private async assertReplacesOwnInvitation(
    tx: InvitationTransaction,
    organizationId: string,
    email: string,
  ): Promise<void> {
    if (!getBrandLimit()) return;
    const open = await tx.invitation.findFirst({
      select: { brandIds: true },
      where: scopedWhere(organizationId, {
        acceptedAt: null,
        email,
        expiresAt: { gt: new Date() },
        revokedAt: null,
      }),
    });
    if (open && this.isOutsideBrandLimit(open)) {
      throw new ConflictException(
        'This person already has an open invitation to other brands. Ask an owner or admin to change it.',
      );
    }
  }

  private isOutsideBrandLimit(
    invitation: Pick<Invitation, 'brandIds'>,
  ): boolean {
    const limit = getBrandLimit();
    return (
      limit !== undefined &&
      (invitation.brandIds.length === 0 ||
        invitation.brandIds.some((id) => !limit.includes(id)))
    );
  }

  /**
   * The invitation for a caller about to change it. A caller limited to some
   * brands may only change one that gives access to nothing else.
   */
  private async getInvitationToChange(
    invitationId: string,
    organizationId: string,
  ): Promise<Invitation> {
    const invitation = await this.getInvitationForOrganization(
      invitationId,
      organizationId,
    );
    if (this.isOutsideBrandLimit(invitation)) {
      throw new NotFoundException('Invitation');
    }
    return invitation;
  }

  private assertInvitationAcceptable(invitation: Invitation): void {
    if (invitation.acceptedAt) {
      throw new GoneException('Invitation has already been accepted');
    }
    if (invitation.revokedAt) {
      throw new GoneException('Invitation has been revoked');
    }
    if (invitation.expiresAt <= new Date()) {
      throw new GoneException('Invitation has expired');
    }
  }

  /**
   * Whoever accepts joins a workspace that already has its brand, so their
   * onboarding is over: left open, it would send them to build a new one.
   */
  private async findOrCreateAcceptedUser(
    tx: InvitationTransaction,
    invitation: Invitation,
  ): Promise<User> {
    const existing = await tx.user.findFirst({
      where: { email: invitation.email, isDeleted: false },
      select: { id: true },
    });

    if (existing) {
      return tx.user.update({
        data: {
          emailVerified: true,
          isInvited: false,
          isOnboardingCompleted: true,
          lastUsedOrganizationId: invitation.organizationId,
        },
        where: { id: existing.id },
      });
    }

    const name = [invitation.firstName, invitation.lastName]
      .filter(Boolean)
      .join(' ');

    const user = await tx.user.create({
      data: {
        email: invitation.email,
        emailVerified: true,
        firstName: invitation.firstName,
        handle: generateHandle(invitation.email),
        isInvited: false,
        isOnboardingCompleted: true,
        lastName: invitation.lastName,
        lastUsedOrganizationId: invitation.organizationId,
        name: name || null,
      },
    });

    await tx.setting.create({ data: { userId: user.id } });

    return user;
  }

  private async findOrCreateAcceptedMember(
    tx: InvitationTransaction,
    invitation: Invitation,
    userId: string,
  ): Promise<Member> {
    const existing = await tx.member.findFirst({
      where: scopedWhere(invitation.organizationId, { userId }),
    });

    // The brands the inviter picked, minus any deleted or moved since (#8600).
    const grantedBrands =
      invitation.brandIds.length > 0
        ? await tx.brand.findMany({
            orderBy: { createdAt: 'asc' },
            select: { id: true },
            where: {
              id: { in: invitation.brandIds },
              isDeleted: false,
              organizationId: invitation.organizationId,
            },
          })
        : [];
    const grantedBrandConnections = grantedBrands.map(({ id }) => ({ id }));

    if (existing) {
      if (existing.isActive) {
        return existing;
      }

      return tx.member.update({
        data: {
          brands: { connect: grantedBrandConnections },
          // A surviving invited brand becomes the current one, as for a new
          // member; with none left the member keeps the brand they had.
          ...(grantedBrands[0] ? { currentBrandId: grantedBrands[0].id } : {}),
          isActive: true,
          roleId: invitation.roleId,
          roleKey: invitation.roleKey,
        },
        where: scopedWhere(invitation.organizationId, { id: existing.id }),
      });
    }

    // currentBrandId is a required per-member invariant (#5219). A newly
    // accepted member starts on the first brand they were invited to, so they
    // land on one they can open. With no brand grant there is no prior
    // selection, so default to the org's oldest non-deleted brand — every org
    // is guaranteed to have at least one.
    const defaultBrand =
      grantedBrands[0] ??
      (await tx.brand.findFirst({
        orderBy: { createdAt: 'asc' },
        select: { id: true },
        where: { isDeleted: false, organizationId: invitation.organizationId },
      }));
    if (!defaultBrand) {
      // A raw Error here surfaces as an unhandled 500 (#5295) — the caller
      // gets no signal that the invitation itself is unacceptable, only a
      // generic server failure.
      throw new ConflictException(
        `Cannot accept invitation: organization ${invitation.organizationId} has no brand`,
      );
    }

    return tx.member.create({
      data: {
        brands: { connect: grantedBrandConnections },
        currentBrandId: defaultBrand.id,
        isActive: true,
        organizationId: invitation.organizationId,
        roleId: invitation.roleId,
        roleKey: invitation.roleKey,
        userId,
      },
    });
  }

  private async deliverInvitation(input: {
    invitation: InvitationWithOrganization;
    rollback?: InvitationDeliveryRollback;
    token: string;
  }): Promise<Invitation> {
    let deliveryError: unknown;

    try {
      await this.sendInvitationEmail(input);
    } catch (error) {
      deliveryError = error;
    }

    if (!deliveryError) {
      const deliveredAt = new Date();
      const delivered = await this.prisma.invitation.updateMany({
        data: { status: 'delivered', updatedAt: deliveredAt },
        where: scopedWhere(input.invitation.organizationId, {
          acceptedAt: null,
          id: input.invitation.id,
          revokedAt: null,
          tokenHash: input.invitation.tokenHash,
        }),
      });

      if (delivered.count !== 1) {
        throw new GoneException('Invitation is no longer available');
      }

      return {
        ...input.invitation,
        status: 'delivered',
        updatedAt: deliveredAt,
      };
    }

    const failedAt = new Date();
    const failed = await this.prisma.invitation.updateMany({
      data: {
        ...(input.rollback ?? {}),
        status: 'delivery-failed',
        updatedAt: failedAt,
      },
      where: scopedWhere(input.invitation.organizationId, {
        acceptedAt: null,
        id: input.invitation.id,
        revokedAt: null,
        tokenHash: input.invitation.tokenHash,
      }),
    });

    if (failed.count !== 1) {
      throw new GoneException('Invitation is no longer available');
    }

    this.logger.error('Failed to send invitation email', deliveryError, {
      ...this.context,
      emailDomain: input.invitation.email.split('@')[1] ?? 'unknown',
      invitationId: input.invitation.id,
      organizationId: input.invitation.organizationId,
    });

    return {
      ...input.invitation,
      ...(input.rollback ?? {}),
      status: 'delivery-failed',
      updatedAt: failedAt,
    };
  }

  private async sendInvitationEmail(input: {
    invitation: InvitationWithOrganization;
    token: string;
  }): Promise<void> {
    const acceptUrl = this.buildAcceptUrl(input.token);
    const organizationLabel =
      input.invitation.organization?.label ?? 'a Genfeed.ai organization';
    const subject = `You're invited to ${organizationLabel}`;
    const html = this.buildInvitationHtml({
      acceptUrl,
      email: input.invitation.email,
      organizationLabel,
    });

    // Each create or resend is a deliberate send with a fresh token.
    await this.activityRecorder.dispatch({
      deduplicationKey: `message.invitation/${input.invitation.id}/${Date.now()}`,
      messages: [
        {
          destination: input.invitation.email,
          message: {
            action: 'send_email',
            payload: { html, subject, to: input.invitation.email },
            type: 'email',
          },
        },
      ],
      organizationId: input.invitation.organizationId,
      source: { id: input.invitation.id, type: 'invitation' },
      topic: 'lifecycle.onboarding',
    });

    this.logger.log('Invitation email dispatched', {
      ...this.context,
      emailDomain: input.invitation.email.split('@')[1] ?? 'unknown',
      invitationId: input.invitation.id,
      organizationId: input.invitation.organizationId,
    });
  }

  private buildInvitationHtml(input: {
    acceptUrl: string;
    email: string;
    organizationLabel: string;
  }): string {
    return buildSystemEmailHtml({
      action: { label: 'Accept invitation', url: input.acceptUrl },
      bodyHtml: buildSystemEmailParagraph(
        `An invitation was sent to ${input.email}. Accept it to join ${input.organizationLabel}. This link expires in 7 days and can only be used once.`,
      ),
      footerNote:
        'If you did not expect this invitation, you can safely ignore this email.',
      preheader: `Join ${input.organizationLabel} on Genfeed.ai.`,
      title: `Join ${input.organizationLabel} on Genfeed.ai`,
    });
  }

  private resolveRedirectUrl(invitation: Invitation): string {
    if (!invitation.redirectUrl) {
      return this.resolveFallbackRedirectUrl(invitation.organizationId);
    }

    const redirectUrl = new URL(invitation.redirectUrl, this.getAppBaseUrl());
    redirectUrl.searchParams.set('invitation', 'accepted');
    return redirectUrl.toString();
  }

  private getApiBaseUrl(): string {
    return this.configService.apiUrl;
  }

  private getAppBaseUrl(): string {
    const configured = this.configService.get('GENFEEDAI_APP_URL');

    if (typeof configured === 'string' && configured.length > 0) {
      return configured.replace(TRAILING_SLASH_PATTERN, '');
    }

    return DEFAULT_APP_URL;
  }
}
