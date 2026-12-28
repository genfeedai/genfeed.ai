import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { MemberRole } from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';

type Membership = { brandId: string; organizationId: string; userId: string };

/**
 * The tables an access check reads: one person who is a plain member of one
 * organization, with one of its two brands assigned to them. They answer with
 * the filters of a query applied, so a check that filters in the database
 * fails here as it would there.
 */
export function createMemberTables({
  brandId,
  organizationId,
  userId,
}: Membership) {
  const tables = createInMemoryTables({
    relations: {
      member: {
        brands: { from: 'id', isMany: true, table: 'brand', to: 'assignedTo' },
        organization: {
          from: 'organizationId',
          table: 'organization',
          to: 'id',
        },
        role: { from: 'roleId', table: 'role', to: 'id' },
      },
    },
  });
  for (const key of Object.values(MemberRole))
    tables.insert('role', { id: key, key });
  const organization = tables.insert('organization', { id: organizationId });
  const member = tables.insert('member', {
    id: `member ${userId}`,
    isActive: true,
    organizationId,
    roleId: MemberRole.USER,
    userId,
  });
  const brand = tables.insert('brand', {
    assignedTo: member.id,
    id: brandId,
    organizationId,
  });
  const otherBrand: Row = tables.insert('brand', {
    assignedTo: null,
    id: `other than ${brandId}`,
    organizationId,
  });
  const client = createInMemoryPrisma(tables) as Prisma.TransactionClient;
  return {
    /** Gives the member the other brand instead of this one. */
    assignOtherBrand: (): void => {
      brand.assignedTo = null;
      otherBrand.assignedTo = member.id;
    },
    /** What a fake Prisma client takes over. */
    delegates: {
      brand: client.brand,
      member: client.member,
      organization: client.organization,
    },
    rows: { brand, member, organization },
  };
}
