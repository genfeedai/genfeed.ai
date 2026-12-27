import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { NON_WRITING_MODEL_CAPABILITIES } from '@genfeedai/contracts/constants';
import { platformTenantProof } from '@libs/prisma/platform-scope';
import { traced } from '@libs/tracing/traced';

/**
 * The keys among `keys` that name a model which reads images and cannot write.
 * A saved default naming one is passed over, never run.
 */
export const findNonWritingModelKeys = traced(
  'findNonWritingModelKeys',
  async (
    prisma: PrismaService,
    keys: ReadonlyArray<string | null | undefined>,
  ): Promise<ReadonlySet<string>> => {
    const wanted = keys.filter((key): key is string => Boolean(key));
    if (wanted.length === 0) {
      return new Set();
    }
    // tenant-scope-ignore: the platform catalog (organizationId null) is shared by every tenant; `key` is its unique index
    const rows = await prisma.model.findMany({
      select: { key: true },
      take: wanted.length,
      where: {
        AND: platformTenantProof(),
        capabilities: { hasSome: [...NON_WRITING_MODEL_CAPABILITIES] },
        isDeleted: false,
        key: { in: wanted },
        organizationId: null,
      },
    });
    return new Set(rows.map((row) => row.key));
  },
);

/** `key`, unless it names a model that cannot write: then no default. */
export const findWritingModelKey = traced(
  'findWritingModelKey',
  async (
    prisma: PrismaService,
    key: string | null | undefined,
  ): Promise<string | undefined> => {
    const nonWriting = await findNonWritingModelKeys(prisma, [key]);
    return key && !nonWriting.has(key) ? key : undefined;
  },
);
