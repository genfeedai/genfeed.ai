import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { describe, expect, it, vi } from 'vitest';
import { seedVoyagerModels, voyagerVideoModels } from './voyager-models.seed';

function prismaWith(existingKeys: string[] = [], isExistingFree = true) {
  const create = vi.fn().mockResolvedValue({});
  const update = vi.fn().mockResolvedValue({});
  const prisma = {
    model: {
      create,
      findUnique: vi.fn(async ({ where }: { where: { key: string } }) =>
        existingKeys.includes(where.key) ? { isFree: isExistingFree } : null,
      ),
      update,
    },
  };
  return { create, prisma: prisma as unknown as PrismaService, update };
}

describe('seedVoyagerModels', () => {
  it('only picks video models that take a prompt or a first frame', () => {
    const models = voyagerVideoModels();
    expect(models.length).toBeGreaterThan(0);
    for (const model of models) {
      expect(model.type).toBe('video');
      expect(
        model.operations.some(
          (operation) =>
            operation === 'text-to-video' || operation === 'image-to-video',
        ),
      ).toBe(true);
    }
  });

  it('creates one hidden, free platform row per model and nothing the second time', async () => {
    const first = prismaWith();
    const written = await seedVoyagerModels(first.prisma);
    expect(written).toBe(voyagerVideoModels().length);
    const data = first.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      category: 'video',
      cost: 0,
      isActive: true,
      isFree: true,
      isPublic: false,
      provider: 'voyager',
    });
    expect(data.key).toBe(`voyager/${data.endpoint}`);

    const second = prismaWith(
      voyagerVideoModels().map((model) => `voyager/${model.id}`),
    );
    await expect(seedVoyagerModels(second.prisma)).resolves.toBe(0);
    expect(second.create).not.toHaveBeenCalled();
    expect(second.update).not.toHaveBeenCalled();
  });

  it('marks a row seeded without isFree as free, since zero cost alone cannot be quoted', async () => {
    const keys = voyagerVideoModels().map((model) => `voyager/${model.id}`);
    const legacy = prismaWith(keys, false);

    await expect(seedVoyagerModels(legacy.prisma)).resolves.toBe(keys.length);
    expect(legacy.create).not.toHaveBeenCalled();
    expect(legacy.update).toHaveBeenCalledWith({
      data: { isFree: true },
      where: { key: keys[0] },
    });
  });
});
