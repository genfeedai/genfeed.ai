import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { traced } from '@libs/tracing/traced';

const operatorWhere = {
  isDeleted: false,
  platformRole: 'SUPERADMIN',
} as const;

const MAX_OPERATORS = 50;

/** The email address of every platform operator, each once. */
export const listOperatorEmails = traced(
  'listOperatorEmails',
  async (prisma: Pick<PrismaService, 'user'>): Promise<string[]> => {
    // tenant-scope-ignore: platform operators are not tenant data
    const admins = await prisma.user.findMany({
      select: { email: true },
      take: MAX_OPERATORS,
      where: operatorWhere,
    });
    return [
      ...new Set(
        admins
          .map((admin) => admin.email?.trim())
          .filter((email): email is string => Boolean(email)),
      ),
    ];
  },
);

export const listOperatorRecipients = traced(
  'listOperatorRecipients',
  async (prisma: Pick<PrismaService, 'user'>) => {
    const readOperators = (after?: string) =>
      // tenant-scope-ignore: platform operators only, never the submitting tenant's users.
      prisma.user.findMany({
        orderBy: { id: 'asc' },
        take: MAX_OPERATORS,
        ...(after ? { cursor: { id: after }, skip: 1 } : {}),
        where: operatorWhere,
        select: {
          id: true,
          email: true,
          lastUsedOrganizationId: true,
          members: {
            where: {
              isActive: true,
              isDeleted: false,
              organization: { isDeleted: false },
            },
            orderBy: { createdAt: 'asc' },
            select: { organizationId: true },
          },
        },
      });
    const operators = await readOperators();
    while (operators.length && operators.length % MAX_OPERATORS === 0) {
      const page = await readOperators(operators.at(-1)?.id);
      if (!page.length) break;
      operators.push(...page);
    }
    return operators;
  },
);
