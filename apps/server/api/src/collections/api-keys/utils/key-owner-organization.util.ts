import type { DesktopKeyTarget } from '@api/collections/api-keys/interfaces/desktop-key-target.interface';
import type { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

type OwnerOrganizationReader = Pick<
  Prisma.TransactionClient,
  'organization' | 'user'
>;

/**
 * Whether the user belongs to the organization right now. Organization is a
 * root model, so this relation-filtered read does not inherit the request
 * tenant; the member filter is the tenant boundary.
 */
export const hasActiveMembership = traced(
  'hasActiveMembership',
  async (
    prisma: OwnerOrganizationReader,
    userId: string,
    organizationId: string,
  ): Promise<boolean> => {
    const organization = await prisma.organization.findFirst({
      select: { id: true },
      where: {
        id: organizationId,
        isDeleted: false,
        members: { some: { userId, isActive: true, isDeleted: false } },
      },
    });
    return organization !== null;
  },
);

/**
 * Where the key of a Desktop sign-in acts on a route that names a target. Only
 * an organization the owner is an active member of is ever returned. A thread
 * of somebody else, or one that does not exist, names none: the route then
 * answers from the key's own organization as if it were missing.
 */
export const findDesktopKeyOrganizationId = traced(
  'findDesktopKeyOrganizationId',
  async (
    prisma: OwnerOrganizationReader,
    userId: string,
    target: DesktopKeyTarget | undefined,
  ): Promise<string | undefined> => {
    if (!target) return undefined;
    if (target.organization === 'thread') {
      const organization = await prisma.organization.findFirst({
        select: { id: true },
        where: {
          agentThreads: {
            some: { id: target.threadId, isDeleted: false, userId },
          },
          isDeleted: false,
          members: { some: { userId, isActive: true, isDeleted: false } },
        },
      });
      return organization?.id;
    }
    const user = await prisma.user.findFirst({
      select: { lastUsedOrganizationId: true },
      where: { id: userId, isDeleted: false },
    });
    const current = user?.lastUsedOrganizationId;
    return current && (await hasActiveMembership(prisma, userId, current))
      ? current
      : undefined;
  },
);
