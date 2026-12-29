import { randomUUID } from 'node:crypto';
import { verifySeatAdmission } from '@api/collections/members/services/seat-admission';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { isCloudDeployment } from '@genfeedai/config';
import { hasAllBrandAccess } from '@genfeedai/contracts/constants';
import type { Prisma } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

const NON_ALPHANUMERIC_RUNS_PATTERN = /[^a-z0-9]+/g;
const EDGE_HYPHENS_PATTERN = /^-+|-+$/g;

type AdminMemberRoleKey = 'admin' | 'member';

export interface AdminAddMemberInput {
  /** Brands to assign. Required in Cloud for a `member` who holds none. */
  brandIds?: string[];
  email: string;
  firstName?: string;
  lastName?: string;
  roleKey: AdminMemberRoleKey;
}

export interface AdminAddMemberResult {
  isMemberCreated: boolean;
  isUserCreated: boolean;
  memberId: string;
  organizationId: string;
  roleKey: string;
  userId: string;
}

export interface AdminMemberSummary {
  email: string | null;
  firstName: string | null;
  isActive: boolean;
  lastName: string | null;
  memberId: string;
  roleKey: string | null;
  userId: string;
}

function createHandle(email: string): string {
  const seed = (email.split('@')[0] ?? 'member')
    .toLowerCase()
    .replace(NON_ALPHANUMERIC_RUNS_PATTERN, '-')
    .replace(EDGE_HYPHENS_PATTERN, '')
    .slice(0, 24);
  return `${seed || 'member'}-${randomUUID().slice(0, 8)}`;
}

/**
 * Adds a person to any organization on behalf of a platform super admin. The
 * member-scoped routes resolve the organization from the caller's own
 * memberships, and the only other way in is an invitation, which emails the
 * person. This path writes the membership directly and sends nothing.
 */
@Traced()
@Injectable()
export class AdminOrganizationMembersService {
  constructor(private readonly prisma: PrismaService) {}

  /** Every member of one organization, oldest first, for an operator. */
  async listMembers(organizationId: string): Promise<AdminMemberSummary[]> {
    // sql-risk-audit: ignore unbounded-read -- one organization's own member rows, bounded by its seat count; a cap would silently hide members from the operator
    const rows = await this.prisma.member.findMany({
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        isActive: true,
        roleKey: true,
        user: { select: { email: true, firstName: true, lastName: true } },
        userId: true,
      },
      where: scopedWhere(organizationId),
    });
    return rows.map((row) => ({
      email: row.user?.email ?? null,
      firstName: row.user?.firstName ?? null,
      isActive: row.isActive,
      lastName: row.user?.lastName ?? null,
      memberId: row.id,
      roleKey: row.roleKey,
      userId: row.userId,
    }));
  }

  async addMember(
    organizationId: string,
    input: AdminAddMemberInput,
  ): Promise<AdminAddMemberResult> {
    const email = input.email.trim().toLowerCase();

    return this.prisma.$transaction(async (tx) => {
      // tenant-scope-ignore: Organization and Role are looked up by id and key; the caller is a super admin behind the IP allow-list, and every Member query below is organization-scoped.
      const organization = await tx.organization.findFirst({
        select: { id: true },
        where: { id: organizationId, isDeleted: false },
      });
      if (!organization) {
        throw new NotFoundException('Organization', organizationId);
      }

      // tenant-scope-ignore: Role is a global catalogue, not a tenant table.
      const role = await tx.role.findFirst({
        select: { id: true, key: true },
        where: { isDeleted: false, key: input.roleKey },
      });
      if (!role) {
        throw new NotFoundException('Role', input.roleKey);
      }

      // tenant-scope-ignore: users are global; the lookup is by unique email.
      const existingUser = await tx.user.findFirst({
        select: { id: true },
        where: { email, isDeleted: false },
      });
      const existingMember = existingUser
        ? await tx.member.findFirst({
            select: {
              brands: {
                select: { id: true },
                where: { isDeleted: false, organizationId },
              },
              currentBrandId: true,
              id: true,
              isActive: true,
            },
            where: scopedWhere(organizationId, { userId: existingUser.id }),
          })
        : null;

      // Settled before the first write, so a refusal leaves nothing behind.
      const brands = await this.planMemberBrands(tx, organizationId, {
        heldBrandIds: existingMember?.brands.map(({ id }) => id) ?? [],
        requestedBrandIds: input.brandIds ?? [],
        roleKey: role.key,
      });

      const firstName = input.firstName?.trim() || undefined;
      const lastName = input.lastName?.trim() || undefined;
      const user =
        existingUser ??
        (await tx.user.create({
          data: {
            email,
            firstName,
            handle: createHandle(email),
            isInvited: true,
            lastName,
            lastUsedOrganizationId: organizationId,
            name: [firstName, lastName].filter(Boolean).join(' ') || undefined,
          },
          select: { id: true },
        }));

      await tx.setting.upsert({
        create: { userId: user.id },
        update: { isDeleted: false },
        where: { userId: user.id },
      });

      if (existingMember) {
        // Keep the current brand unless the member could not open it.
        const nextCurrentBrandId =
          brands.isBrandBound &&
          !brands.heldBrandIds.includes(existingMember.currentBrandId)
            ? brands.heldBrandIds[0]
            : undefined;
        await tx.member.update({
          data: {
            brands: { connect: brands.connections },
            ...(nextCurrentBrandId
              ? { currentBrandId: nextCurrentBrandId }
              : {}),
            isActive: true,
            roleId: role.id,
            roleKey: role.key,
          },
          where: scopedWhere(organizationId, { id: existingMember.id }),
        });
        if (!existingMember.isActive)
          await verifySeatAdmission(tx, organizationId, existingMember.id);
        return {
          isMemberCreated: false,
          isUserCreated: !existingUser,
          memberId: existingMember.id,
          organizationId,
          roleKey: role.key,
          userId: user.id,
        };
      }

      const currentBrandId = brands.defaultBrandId;
      if (!currentBrandId) {
        throw new NotFoundException('Brand', organizationId);
      }

      const member = await tx.member.create({
        data: {
          brands: { connect: brands.connections },
          currentBrandId,
          isActive: true,
          organizationId,
          roleId: role.id,
          roleKey: role.key,
          userId: user.id,
        },
        select: { id: true },
      });

      await verifySeatAdmission(tx, organizationId, member.id);
      return {
        isMemberCreated: true,
        isUserCreated: !existingUser,
        memberId: member.id,
        organizationId,
        roleKey: role.key,
        userId: user.id,
      };
    });
  }

  /**
   * The brands a member gets and the ones they will then hold. In Cloud a
   * member reaches only their assigned brands, so a member role with none is
   * refused, unless the organization has no brand to assign.
   */
  private async planMemberBrands(
    tx: Prisma.TransactionClient,
    organizationId: string,
    member: {
      heldBrandIds: string[];
      requestedBrandIds: readonly string[];
      roleKey: string;
    },
  ) {
    const grantedBrandIds = await this.resolveGrantedBrandIds(
      tx,
      organizationId,
      member.requestedBrandIds,
    );
    const heldBrandIds = [...grantedBrandIds, ...member.heldBrandIds];
    const isBrandBound =
      isCloudDeployment() && !hasAllBrandAccess(member.roleKey);
    const oldestBrand = await tx.brand.findFirst({
      orderBy: { createdAt: 'asc' },
      select: { id: true },
      where: scopedWhere(organizationId),
    });
    if (isBrandBound && heldBrandIds.length === 0 && oldestBrand) {
      throw new BadRequestException({
        detail: 'Pass brandIds with at least one brand for the member role',
        title: 'Brands required',
      });
    }
    return {
      connections: grantedBrandIds.map((id) => ({ id })),
      // currentBrandId is required per member (#5219): default to the
      // organization's oldest brand, as invitation acceptance does.
      defaultBrandId: grantedBrandIds[0] ?? oldestBrand?.id,
      heldBrandIds,
      isBrandBound,
    };
  }

  /** The requested brands, oldest first. Each must be the organization's own. */
  private async resolveGrantedBrandIds(
    tx: Prisma.TransactionClient,
    organizationId: string,
    brandIds: readonly string[],
  ): Promise<string[]> {
    const requested = [...new Set(brandIds)];
    if (requested.length === 0) {
      return [];
    }
    // sql-risk-audit: ignore unbounded-read -- bounded by the requested ids, which the request schema caps
    const brands = await tx.brand.findMany({
      orderBy: { createdAt: 'asc' },
      select: { id: true },
      where: scopedWhere(organizationId, { id: { in: requested } }),
    });
    if (brands.length !== requested.length) {
      throw new BadRequestException({
        detail: 'Every brandId must be a brand of this organization',
        title: 'Unknown brand',
      });
    }
    return brands.map(({ id }) => id);
  }
}
