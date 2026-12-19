import { buildCardView } from '@mcp/ui/card-data';

const draft = {
  deletedOnPlatform: false,
  draftUrl: null,
  media: { deleted: [], kept: [] },
  platform: 'twitter',
  platformDeletion: 'not-requested',
  postId: 'post-1',
  previousStatus: 'draft',
  publishedUrl: null,
  verified: { mediaGone: true, postGone: true },
};

const live = {
  ...draft,
  platform: 'instagram',
  previousStatus: 'public',
  publishedUrl: 'https://www.instagram.com/p/abc/',
};

describe('receipts for deleting and moving content', () => {
  it('says a draft is deleted and was never published', () => {
    const view = buildCardView('delete_post', draft);

    expect(view?.title).toBe('Post deleted');
    expect(view?.cards).toHaveLength(1);
    expect(view?.cards[0]).toMatchObject({
      description: '',
      facts: [
        { label: 'Channel', value: 'X' },
        { label: 'Was', value: 'Draft' },
        { label: 'On X', value: 'Never published' },
      ],
      status: 'completed',
      title: 'Post deleted',
    });
  });

  it('warns that the network copy of a published post is still live, and links it', () => {
    const card = buildCardView('delete_post', {
      ...live,
      media: {
        deleted: ['asset-1', 'asset-2'],
        kept: [{ id: 'asset-3', reason: 'used-by-another-post' }],
      },
    })?.cards[0];

    expect(card).toMatchObject({
      description:
        'The post is gone from Genfeed. The copy on Instagram is still live.',
      facts: [
        { label: 'Channel', value: 'Instagram' },
        { label: 'Was', value: 'Published' },
        { label: 'On Instagram', value: 'Still live' },
        { label: 'Media deleted', value: '2 files' },
        { label: 'Media kept', value: '1 file, another post uses it' },
      ],
      linkLabel: 'Open on Instagram',
      url: 'https://www.instagram.com/p/abc/',
    });
  });

  it('says a provider still holds the draft, and links it as a draft', () => {
    const card = buildCardView('delete_post', {
      ...draft,
      draftUrl: 'https://dev.to/a/a-title-temp-slug-1',
      platform: 'devto',
    })?.cards[0];

    expect(card?.facts).toContainEqual({ label: 'Was', value: 'Draft' });
    expect(card?.facts).toContainEqual({
      label: 'On Dev.to',
      value: 'Draft still there',
    });
    expect(card).toMatchObject({
      linkLabel: 'Open draft on Dev.to',
      url: 'https://dev.to/a/a-title-temp-slug-1',
    });
  });

  it('does not link a network copy that was deleted too', () => {
    const card = buildCardView('delete_post', {
      ...live,
      deletedOnPlatform: true,
      platformDeletion: 'deleted',
    })?.cards[0];

    expect(card?.facts).toContainEqual({
      label: 'On Instagram',
      value: 'Deleted there too',
    });
    expect(card?.url).toBeUndefined();
  });

  it('does not claim a post was never published when nothing says so', () => {
    const card = buildCardView('delete_post', {
      ...draft,
      previousStatus: 'unlisted',
    })?.cards[0];

    expect(card?.facts).toContainEqual({ label: 'On X', value: 'Not checked' });
  });

  it.each([
    [{ mediaGone: true, postGone: false }, 'Post not confirmed deleted'],
    [{ mediaGone: false, postGone: true }, 'Post deleted'],
  ])('asks for a check when the read-back says %j', (verified, title) => {
    const card = buildCardView('delete_post', { ...draft, verified })?.cards[0];

    expect(card).toMatchObject({ status: 'needs_attention', title });
    expect(card?.description).not.toBe('');
  });

  it.each([
    [true, 'completed', 'Library file deleted'],
    [false, 'needs_attention', 'Library file not confirmed deleted'],
  ])(
    'shows a deleted Library file with read-back %s',
    (verified, status, title) => {
      expect(
        buildCardView('delete_asset', { assetId: 'asset-1', verified })
          ?.cards[0],
      ).toMatchObject({ status, title });
    },
  );

  it('counts what moved and why the rest stayed', () => {
    const card = buildCardView('move_library_assets', {
      moved: [
        {
          droppedTagIds: ['tag-1'],
          folderId: null,
          id: 'asset-1',
          isCharacterCleared: false,
        },
      ],
      refused: [
        { id: 'asset-2', reason: 'in_progress' },
        { id: 'asset-3', reason: 'in_progress' },
      ],
      targetBrandId: 'brand-1',
    })?.cards[0];

    expect(card).toMatchObject({
      facts: [
        { label: 'Moved', value: '1 file' },
        { label: 'Not moved', value: '2 files, still generating' },
        { label: 'Lost tags', value: '1 file' },
        { label: 'Not in a folder', value: '1 file' },
      ],
      status: 'needs_attention',
    });
  });

  it('says so when nothing moved', () => {
    expect(
      buildCardView('move_library_assets', { moved: [], refused: [] })?.title,
    ).toBe('No Library files were moved');
  });

  it('reports when a published post was edited on the social network too', () => {
    const card = buildCardView('edit_published_post', {
      description: 'Updated LinkedIn copy',
      editedOnPlatform: true,
      label: null,
      platform: 'linkedin',
      postId: 'post-1',
      publishedUrl: 'https://www.linkedin.com/feed/update/urn:li:ugcPost:12345',
    })?.cards[0];

    expect(card).toMatchObject({
      facts: [
        { label: 'Channel', value: 'LinkedIn' },
        { label: 'On LinkedIn', value: 'Edited there too' },
      ],
      linkLabel: 'Open on LinkedIn',
      status: 'completed',
      title: 'Post edited',
      url: 'https://www.linkedin.com/feed/update/urn:li:ugcPost:12345',
    });
  });

  it('reports when only Genfeed’s stored copy changed (localOnly)', () => {
    const card = buildCardView('edit_published_post', {
      description: 'Updated X copy',
      editedOnPlatform: false,
      label: null,
      platform: 'twitter',
      postId: 'post-2',
      publishedUrl: 'https://x.com/a/status/123456789',
    })?.cards[0];

    expect(card).toMatchObject({
      facts: [
        { label: 'Channel', value: 'X' },
        { label: 'On X', value: 'Not changed (Genfeed only)' },
      ],
      status: 'completed',
      title: 'Genfeed copy updated',
    });
  });
});
