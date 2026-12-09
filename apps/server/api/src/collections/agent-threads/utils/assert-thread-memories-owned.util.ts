import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { traced } from '@libs/tracing/traced';

/**
 * A thread pins memories to its prompt. Each pinned id must be a live memory of
 * the thread's organization, so a thread never carries a memory id of another
 * one.
 */
export const assertThreadMemoriesOwned = traced(
  'assertThreadMemoriesOwned',
  async (
    prisma: PrismaService,
    organizationId: string,
    memoryEntryIds: readonly string[] | undefined,
  ): Promise<void> => {
    const ids = [...new Set(memoryEntryIds ?? [])];
    if (ids.length === 0) return;

    const owned = await prisma.agentMemory.findMany({
      select: { id: true },
      where: { id: { in: ids }, isDeleted: false, organizationId },
    });
    const ownedIds = new Set(owned.map((memory) => memory.id));
    const missing = ids.find((id) => !ownedIds.has(id));
    if (missing) throw new NotFoundException('Memory', missing);
  },
);
