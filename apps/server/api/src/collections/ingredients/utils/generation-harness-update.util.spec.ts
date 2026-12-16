import { updateGenerationHarness } from '@api/collections/ingredients/utils/generation-harness-update.util';
import { describe, expect, it, vi } from 'vitest';

/** A stored receipt that another process may change before the write lands. */
function store(initial: unknown, interleaved: Record<string, unknown>[] = []) {
  const state = { harness: initial };
  const findFirst = vi.fn(async () => ({ generationHarness: state.harness }));
  const updateMany = vi.fn(
    async ({
      data,
      where,
    }: {
      data: { generationHarness: unknown };
      where: { generationHarness: { equals: unknown } };
    }) => {
      const other = interleaved.shift();
      if (other) state.harness = { ...(state.harness as object), ...other };
      if (
        JSON.stringify(where.generationHarness.equals) !==
        JSON.stringify(state.harness)
      )
        return { count: 0 };
      state.harness = data.generationHarness;
      return { count: 1 };
    },
  );
  return {
    findFirst,
    prisma: { ingredient: { findFirst, updateMany } } as never,
    state,
    updateMany,
  };
}

describe('updateGenerationHarness', () => {
  it('keeps what another step wrote between the read and the write', async () => {
    const { prisma, state } = store({ status: 'applied' }, [
      { judge: 'passed' },
    ]);

    await updateGenerationHarness(prisma, 'org-1', 'image-1', (harness) => ({
      ...harness,
      palette: 'red',
    }));

    expect(state.harness).toEqual({
      judge: 'passed',
      palette: 'red',
      status: 'applied',
    });
  });

  it('reads and writes inside the organization only', async () => {
    const { findFirst, prisma, updateMany } = store({ status: 'applied' });

    await updateGenerationHarness(prisma, 'org-1', 'image-1', (h) => ({
      ...h,
    }));

    const scope = {
      where: expect.objectContaining({
        id: 'image-1',
        organizationId: 'org-1',
      }),
    };
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining(scope));
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining(scope));
  });

  it('writes nothing without a receipt or when the change declines', async () => {
    const empty = store(null);
    const declined = store({ status: 'applied' });

    expect(
      await updateGenerationHarness(empty.prisma, 'org-1', 'i', (h) => h),
    ).toBeNull();
    expect(
      await updateGenerationHarness(declined.prisma, 'org-1', 'i', () => null),
    ).toBeNull();
    expect(empty.updateMany).not.toHaveBeenCalled();
    expect(declined.updateMany).not.toHaveBeenCalled();
  });

  it('says so when the receipt never holds still', async () => {
    const { prisma } = store(
      { status: 'applied' },
      Array.from({ length: 9 }, (_, n) => ({ n })),
    );

    await expect(
      updateGenerationHarness(prisma, 'org-1', 'i', (h) => ({ ...h, x: 1 })),
    ).rejects.toThrow('generation_harness_update_contended');
  });
});
