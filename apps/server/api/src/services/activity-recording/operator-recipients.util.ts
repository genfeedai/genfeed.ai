import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { traced } from '@libs/tracing/traced';

const MAX_OPERATORS = 50;

/** The email address of every platform operator, each once. */
export const listOperatorEmails = traced(
  'listOperatorEmails',
  async (prisma: Pick<PrismaService, 'user'>): Promise<string[]> => {
    // tenant-scope-ignore: platform operators are not tenant data
    const admins = await prisma.user.findMany({
      select: { email: true },
      take: MAX_OPERATORS,
      where: { isDeleted: false, platformRole: 'SUPERADMIN' },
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
