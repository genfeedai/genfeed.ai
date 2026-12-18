import {
  extractFirstLink,
  resolveLinkPreview,
} from '@api/shared/utils/link-preview/link-preview.util';
import { safeFetch } from '@libs/security/destination-guard';

vi.mock('@libs/security/destination-guard', () => ({ safeFetch: vi.fn() }));

const html = (body: string, contentType = 'text/html; charset=utf-8') =>
  new Response(body, { headers: { 'content-type': contentType } });

describe('extractFirstLink', () => {
  it.each([
    ['Watch https://youtu.be/abc123XYZ_- now', 'https://youtu.be/abc123XYZ_-'],
    ['See (https://example.com/a?b=1).', 'https://example.com/a?b=1'],
    [
      'First https://a.example/x then https://b.example/y',
      'https://a.example/x',
    ],
  ])('finds the link in %s', (caption, expected) => {
    expect(extractFirstLink(caption)).toBe(expected);
  });

  it('returns null without a link', () => {
    expect(extractFirstLink('No link, just text')).toBeNull();
  });
});

describe('resolveLinkPreview', () => {
  beforeEach(() => {
    vi.mocked(safeFetch).mockReset();
  });

  it('reads Open Graph tags and resolves a relative image against the page', async () => {
    vi.mocked(safeFetch).mockResolvedValue(
      html(`<head><title>Fallback</title>
        <meta property="og:title" content="Real title">
        <meta property="og:description" content="Desc">
        <meta property="og:image" content="/cover.png"></head>`),
    );

    await expect(
      resolveLinkPreview('https://example.com/post'),
    ).resolves.toEqual({
      description: 'Desc',
      imageUrl: 'https://example.com/cover.png',
      title: 'Real title',
      url: 'https://example.com/post',
    });
  });

  it.each([
    [true, 'https://img.youtube.com/vi/dQw4w9WgXcQ/maxresdefault.jpg'],
    [false, 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg'],
  ])(
    'reads a YouTube video from oEmbed (full-size image: %s)',
    async (hasFullSize, imageUrl) => {
      vi.mocked(safeFetch).mockImplementation((input) =>
        Promise.resolve(
          String(input).includes('/oembed')
            ? Response.json({
                author_name: 'Genfeed',
                thumbnail_url:
                  'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
                title: 'Episode 12',
              })
            : new Response(null, { status: hasFullSize ? 200 : 404 }),
        ),
      );

      await expect(
        resolveLinkPreview('https://youtu.be/dQw4w9WgXcQ'),
      ).resolves.toEqual({
        description: 'Genfeed on YouTube',
        imageUrl,
        title: 'Episode 12',
        url: 'https://youtu.be/dQw4w9WgXcQ',
      });
    },
  );

  it('falls back to the title tag and the meta description', async () => {
    vi.mocked(safeFetch).mockResolvedValue(
      html(
        '<head><title>Plain title</title><meta name="description" content="Plain"></head>',
      ),
    );

    await expect(
      resolveLinkPreview('https://example.com/'),
    ).resolves.toMatchObject({
      description: 'Plain',
      imageUrl: null,
      title: 'Plain title',
    });
  });

  it('gives no preview for a page without a title, a non-HTML page or a failed fetch', async () => {
    vi.mocked(safeFetch).mockResolvedValueOnce(html('<head></head>'));
    await expect(
      resolveLinkPreview('https://example.com/a'),
    ).resolves.toBeNull();

    vi.mocked(safeFetch).mockResolvedValueOnce(
      html('{"a":1}', 'application/json'),
    );
    await expect(
      resolveLinkPreview('https://example.com/b'),
    ).resolves.toBeNull();

    vi.mocked(safeFetch).mockRejectedValueOnce(new Error('blocked'));
    await expect(
      resolveLinkPreview('https://example.com/c'),
    ).resolves.toBeNull();
  });
});
