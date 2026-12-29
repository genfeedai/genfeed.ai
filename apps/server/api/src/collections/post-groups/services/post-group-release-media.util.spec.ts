import { withMediaKinds } from '@api/collections/post-groups/services/post-group-release-media.util';

describe('withMediaKinds', () => {
  it.each([
    ['IMAGE', 'image'],
    ['VIDEO', 'video'],
  ])(
    'reads the kind of %s media the caller left out',
    async (category, kind) => {
      const tx = {
        ingredient: {
          findMany: async ({ where }: { where: { organizationId: string } }) =>
            where.organizationId === 'org-1'
              ? [{ category, id: 'asset-1' }]
              : [],
        },
      } as never;
      const input = { media: [{ assetId: 'asset-1', order: 0 }] };

      expect(await withMediaKinds(tx, 'org-1', input)).toEqual({
        media: [{ assetId: 'asset-1', kind, order: 0 }],
      });
      await expect(withMediaKinds(tx, 'org-2', input)).rejects.toThrow(
        'does not belong to your organization',
      );
    },
  );
});
