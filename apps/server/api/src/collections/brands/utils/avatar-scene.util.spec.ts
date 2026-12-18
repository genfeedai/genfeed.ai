import { describe, expect, it } from 'vitest';
import { applyAvatarSceneChange } from './avatar-scene.util';

const scene = { ingredientId: 'portrait', presenter: 'heygen:public:one' };
const second = { ...scene, presenter: 'two' };
const prisma = {
  ingredient: {
    findFirst: async ({ where }: { where: Record<string, unknown> }) =>
      where.organizationId === 'org' &&
      where.brandId === 'brand' &&
      where.category === 'IMAGE' &&
      where.isDeleted === false
        ? { id: 'portrait' }
        : null,
  },
} as unknown as Parameters<typeof applyAvatarSceneChange>[0];

describe('presenter scenes', () => {
  it('adds a Library portrait once per presenter and removes only that association', async () => {
    const saved = await applyAvatarSceneChange(
      prisma,
      'org',
      'brand',
      [second, scene],
      { ...scene, action: 'add' },
    );
    expect(saved).toEqual([second, scene]);
    expect(
      await applyAvatarSceneChange(prisma, 'org', 'brand', saved, {
        ...scene,
        action: 'remove',
      }),
    ).toEqual([second]);
  });
  it.each([
    ['other', 'brand'],
    ['org', 'other'],
  ])('rejects inaccessible portraits for %s / %s', async (org, brand) => {
    await expect(
      applyAvatarSceneChange(prisma, org, brand, [], {
        ...scene,
        action: 'add',
      }),
    ).rejects.toThrow('available image');
  });
});
