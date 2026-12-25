import {
  parseRecheckArgs,
  type RecheckClient,
  recheckStoppedInstagramPosts,
  stoppedInstagramPostsWhere,
} from './recheck-stopped-instagram-posts';

const NOW = new Date('2026-12-25T12:00:00.000Z');

function createClient() {
  const count = vi.fn().mockResolvedValue(3);
  const updateMany = vi.fn().mockResolvedValue({ count: 3 });
  return {
    client: { post: { count, updateMany } } as RecheckClient,
    updateMany,
  };
}

describe('recheck stopped Instagram posts', () => {
  it('only counts unless --live is passed', async () => {
    const { client, updateMany } = createClient();
    const args = parseRecheckArgs(['--organization-id=org-1']);

    expect(await recheckStoppedInstagramPosts(client, args, NOW)).toEqual({
      matched: 3,
      updated: 0,
    });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('makes the stopped posts of one organization due again when live', async () => {
    const { client, updateMany } = createClient();
    const args = parseRecheckArgs(['--organization-id=org-1', '--live']);

    expect(await recheckStoppedInstagramPosts(client, args, NOW)).toEqual({
      matched: 3,
      updated: 3,
    });
    expect(updateMany).toHaveBeenCalledWith({
      data: { analyticsNextCollectAt: NOW, isAnalyticsEnabled: true },
      where: stoppedInstagramPostsWhere('org-1'),
    });
  });

  it('leaves alone a post whose owner turned analytics off', () => {
    // Only the collector stores a failure that is not retryable.
    expect(stoppedInstagramPostsWhere('org-1')).toMatchObject({
      AND: [
        {
          analyticsCollectionError: {
            equals: 'analytics.collection_failed',
            path: ['code'],
          },
        },
        { analyticsCollectionError: { equals: false, path: ['isRetryable'] } },
      ],
      isDeleted: false,
      organizationId: 'org-1',
      platform: 'instagram',
    });
  });

  it('refuses to run without an organization or with an unknown flag', () => {
    expect(() => parseRecheckArgs(['--live'])).toThrow('--organization-id');
    expect(() =>
      parseRecheckArgs(['--organization-id=org-1', '--all']),
    ).toThrow('Unknown argument: --all');
  });
});
