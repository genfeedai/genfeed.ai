vi.mock('@genfeedai/prisma', async () => {
  const { canonicalPrismaMock } = await import(
    '@api/shared/testing/prisma-mock'
  );
  return canonicalPrismaMock();
});

import { UsersService } from '@api/collections/users/services/users.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { LoggerService } from '@libs/logger/logger.service';

interface Row {
  createdAt: Date;
  id: string;
  isDefault: boolean;
  isDeleted: boolean;
  platformRole: 'USER' | 'SUPERADMIN';
}

type Where = Record<string, unknown>;

/** Evaluates only the filters the bootstrap uses and refuses any other. */
function matchesWhere(row: Row, where: Where): boolean {
  return Object.entries(where).every(([key, value]) => {
    if (key === 'id' && typeof value === 'string') return row.id === value;
    if (key === 'id') return row.id !== (value as { not: string }).not;
    if (key === 'isDefault') return row.isDefault === value;
    if (key === 'isDeleted') return row.isDeleted === value;
    if (key === 'OR') {
      return (value as Where[]).some((clause) => {
        if ('platformRole' in clause) {
          return row.platformRole === clause.platformRole;
        }
        const lt = (clause.createdAt as { lt: Date }).lt;
        return row.createdAt < lt;
      });
    }
    throw new Error(`Unmodelled filter ${key}`);
  });
}

function build(rows: Row[]) {
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(0),
    user: {
      findFirst: async ({ where }: { where: Where }) =>
        rows.find((row) => matchesWhere(row, where)) ?? null,
      update: async ({
        data,
        where,
      }: {
        data: Partial<Row>;
        where: { id: string };
      }) => {
        const row = rows.find((candidate) => candidate.id === where.id);
        Object.assign(row as Row, data);
        return row;
      },
    },
  };
  const prisma = {
    $transaction: async <T>(run: (client: typeof tx) => Promise<T>) => run(tx),
  } as unknown as PrismaService;
  return {
    service: new UsersService(prisma, {
      error: vi.fn(),
      log: vi.fn(),
      warn: vi.fn(),
    } as unknown as LoggerService),
    tx,
  };
}

const row = (id: string, day: number, patch: Partial<Row> = {}): Row => ({
  createdAt: new Date(Date.UTC(2026, 0, day)),
  id,
  isDefault: false,
  isDeleted: false,
  platformRole: 'USER',
  ...patch,
});

describe('UsersService.promoteFirstAccountToSuperAdmin', () => {
  it('promotes the first real account', async () => {
    const rows = [row('first', 2)];
    const { service, tx } = build(rows);

    await expect(
      service.promoteFirstAccountToSuperAdmin('first'),
    ).resolves.toBe(true);
    expect(rows[0].platformRole).toBe('SUPERADMIN');
    expect(tx.$executeRaw).toHaveBeenCalledOnce();
  });

  it('ignores the seeded local identity and deleted accounts', async () => {
    const rows = [
      row('local', 1, { isDefault: true }),
      row('gone', 1, { isDeleted: true }),
      row('first', 2),
    ];
    const { service } = build(rows);

    await expect(
      service.promoteFirstAccountToSuperAdmin('first'),
    ).resolves.toBe(true);
  });

  it('leaves a later account as a user', async () => {
    const rows = [row('first', 2), row('second', 3)];
    const { service } = build(rows);

    await expect(
      service.promoteFirstAccountToSuperAdmin('second'),
    ).resolves.toBe(false);
    expect(rows[1].platformRole).toBe('USER');
  });

  it('leaves an account alone when the install already has a superadmin', async () => {
    const rows = [
      row('operator', 5, { platformRole: 'SUPERADMIN' }),
      row('earlier-but-newer-id', 4),
    ];
    const { service } = build(rows);

    await expect(
      service.promoteFirstAccountToSuperAdmin('earlier-but-newer-id'),
    ).resolves.toBe(false);
  });

  it('promotes nobody for an account that does not exist', async () => {
    const { service } = build([]);

    await expect(
      service.promoteFirstAccountToSuperAdmin('ghost'),
    ).resolves.toBe(false);
  });
});
