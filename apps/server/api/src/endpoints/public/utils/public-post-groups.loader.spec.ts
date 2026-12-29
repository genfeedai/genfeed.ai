import { loadBrandPostGroups } from './public-post-groups.loader';

describe('loadBrandPostGroups', () => {
  it('leads with the live copy when another network removed its own', async () => {
    const copies = [
      { id: 'on-instagram', platform: 'instagram', removed: true },
      { id: 'on-x', platform: 'twitter', removed: false },
    ];
    const visible = new Set<string>();
    const prisma = {
      $queryRaw: vi.fn(async () =>
        copies
          .filter((copy) => visible.has(copy.id))
          .map(({ id, platform }) => ({
            createdAt: new Date('2026-12-24T16:00:00.000Z'),
            description: 'The same caption on both networks',
            groupId: 'release-1',
            id,
            platform,
            publishedAt: new Date('2026-12-24T16:00:00.000Z'),
            url: null,
          })),
      ),
      post: {
        findMany: vi.fn(
          async ({ where }: { where: { removedFromPlatformAt?: null } }) => {
            const rows = copies.filter(
              (copy) =>
                !copy.removed || where.removedFromPlatformAt === undefined,
            );
            for (const { id } of rows) visible.add(id);
            return rows.map(({ id }) => ({ id }));
          },
        ),
      },
    };

    const groups = await loadBrandPostGroups(prisma as never, 'brand-1');

    expect(groups.map((group) => group.lead.id)).toEqual(['on-x']);
    expect(groups[0]?.members.map((member) => member.id)).toEqual(['on-x']);
  });
});
