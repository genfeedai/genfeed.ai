import { LinkCardService } from '@api/collections/tracked-links/services/link-card.service';
import { PostLinkShortenerService } from '@api/collections/tracked-links/services/post-link-shortener.service';
import { TrackedLinksService } from '@api/collections/tracked-links/services/tracked-links.service';
import { resolveLinkPreview } from '@api/shared/utils/link-preview/link-preview.util';
import { asPrismaService } from '@libs/prisma/prisma.mock';

vi.mock('@api/shared/utils/link-preview/link-preview.util', () => ({
  resolveLinkPreview: vi.fn().mockResolvedValue(null),
}));

describe('PostLinkShortenerService', () => {
  const caption =
    'Episode: https://youtu.be/abc, podcast https://example.com/p. http://insecure.test/x';

  const makeService = (post: Record<string, unknown> = { id: 'post-1' }) => {
    const prisma = {
      brand: { findFirst: vi.fn().mockResolvedValue({ id: 'brand-1' }) },
      post: {
        findFirst: vi.fn().mockResolvedValue({ brandId: 'brand-1', ...post }),
      },
      trackedLink: {
        create: vi.fn(({ data }) => Promise.resolve({ id: 'link-1', ...data })),
        findFirst: vi.fn().mockResolvedValue(null),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const client = asPrismaService(prisma);

    return {
      prisma,
      service: new PostLinkShortenerService(
        new TrackedLinksService(client),
        new LinkCardService(client),
      ),
    };
  };

  beforeEach(() => {
    vi.stubEnv('SHORT_LINK_BASE_URL', 'https://go.test');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('swaps HTTPS URLs for short links and leaves unsafe ones as written', async () => {
    const { service } = makeService();

    const text = await service.shortenPostLinks({
      description: caption,
      organizationId: 'org-1',
      platform: 'twitter',
      postId: 'post-1',
    });

    expect(text).toMatch(
      /^Episode: https:\/\/go\.test\/\S{8}, podcast https:\/\/go\.test\/\S{8}\. http:\/\/insecure\.test\/x$/,
    );
  });

  it('leaves an article body written for Dev.to untouched', async () => {
    const { prisma, service } = makeService();
    const body =
      '<p><a href="https://github.com/genfeedai/genfeed.ai">Genfeed</a></p><img src="https://raw.githubusercontent.com/genfeedai/genfeed.ai/master/a.gif">';

    const text = await service.shortenPostLinks({
      description: body,
      organizationId: 'org-1',
      platform: 'devto',
      postId: 'post-1',
    });

    expect(text).toBe(body);
    expect(prisma.trackedLink.create).not.toHaveBeenCalled();
  });

  it('reuses the link already created for the same post and URL', async () => {
    const { prisma, service } = makeService();
    prisma.trackedLink.findFirst.mockResolvedValue({
      id: 'link-1',
      shortUrl: 'https://go.test/KEEP1234',
    });

    const text = await service.shortenPostLinks({
      description: 'Watch https://youtu.be/abc',
      organizationId: 'org-1',
      postId: 'post-1',
    });

    expect(text).toBe('Watch https://go.test/KEEP1234');
    expect(prisma.trackedLink.create).not.toHaveBeenCalled();
  });

  it("files the link under the post's brand and campaign", async () => {
    const { prisma, service } = makeService({
      campaign: { name: 'Launch' },
      id: 'post-1',
    });

    await service.shortenPostLinks({
      description: 'Read https://example.com/p',
      organizationId: 'org-1',
      platform: 'twitter',
      postId: 'post-1',
    });

    const [{ data }] = prisma.trackedLink.create.mock.calls[0] ?? [];
    expect(data).toMatchObject({ brandId: 'brand-1', campaignName: 'Launch' });
    expect(new URL(data.originalUrl).searchParams.get('utm_campaign')).toBe(
      'Launch',
    );
  });

  it.each([
    ['the post turns tracking off', { isLinkTrackingEnabled: false }, false],
    [
      'its thread turns tracking off',
      {
        isLinkTrackingEnabled: null,
        parent: { isLinkTrackingEnabled: false },
      },
      false,
    ],
    [
      'the organization turns tracking off',
      { organization: { settings: { isLinkTrackingEnabled: false } } },
      false,
    ],
    [
      'the post turns it on over the organization',
      {
        isLinkTrackingEnabled: true,
        organization: { settings: { isLinkTrackingEnabled: false } },
      },
      true,
    ],
  ])('follows the closest choice when %s', async (_name, post, isShortened) => {
    const { service } = makeService({ id: 'post-1', ...post });

    const text = await service.shortenPostLinks({
      description: 'Read https://example.com/p',
      organizationId: 'org-1',
      postId: 'post-1',
    });

    expect(text.startsWith('Read https://go.test/')).toBe(isShortened);
  });

  it('does not wait for the preview card of a slow destination', async () => {
    vi.mocked(resolveLinkPreview).mockReturnValueOnce(new Promise(() => {}));
    const { service } = makeService();

    await expect(
      service.shortenPostLinks({
        description: 'Read https://example.com/p',
        organizationId: 'org-1',
        postId: 'post-1',
      }),
    ).resolves.toContain('https://go.test/');
  });

  it('shortens the replies of a thread and keeps one it cannot read', async () => {
    const { prisma, service } = makeService();
    prisma.post.findFirst.mockImplementation(({ where }) =>
      JSON.stringify(where).includes('reply-2')
        ? Promise.reject(new Error('db down'))
        : Promise.resolve({ id: 'reply-1' }),
    );

    const replies = await service.shortenThreadChildren(
      [
        { description: 'One https://example.com/1', id: 'reply-1' },
        { description: 'Two https://example.com/2', id: 'reply-2' },
      ],
      { organizationId: 'org-1', platform: 'twitter' },
    );

    expect(replies[0]?.description).toMatch(/^One https:\/\/go\.test\/\S{8}$/);
    expect(replies[1]?.description).toBe('Two https://example.com/2');
  });

  it('does not shorten an already-short link', async () => {
    const { service } = makeService();

    const text = await service.shortenPostLinks({
      description: 'Watch https://go.test/KEEP1234',
      organizationId: 'org-1',
      postId: 'post-1',
    });

    expect(text).toBe('Watch https://go.test/KEEP1234');
  });

  it('returns a caption without URLs unchanged', async () => {
    const { service } = makeService();

    const text = await service.shortenPostLinks({
      description: 'No links here',
      organizationId: 'org-1',
      postId: 'post-1',
    });

    expect(text).toBe('No links here');
  });

  it('leaves a URL as written when its link cannot be created', async () => {
    const { prisma, service } = makeService();
    prisma.trackedLink.findFirst.mockRejectedValue(new Error('db down'));

    const text = await service.shortenPostLinks({
      description: 'Watch https://youtu.be/abc',
      organizationId: 'org-1',
      postId: 'post-1',
    });

    expect(text).toBe('Watch https://youtu.be/abc');
  });
});
