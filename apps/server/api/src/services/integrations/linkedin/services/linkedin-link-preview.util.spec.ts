import {
  extractLinkedInArticleUrl,
  resolveLinkedInLinkPreview,
} from '@api/services/integrations/linkedin/services/linkedin-link-preview.util';
import { safeFetch } from '@libs/security/destination-guard';

vi.mock('@libs/security/destination-guard', () => ({ safeFetch: vi.fn() }));

const html = (body: string, contentType = 'text/html; charset=utf-8') =>
  new Response(body, { headers: { 'content-type': contentType } });

describe('extractLinkedInArticleUrl', () => {
  it.each([
    ['Watch https://youtu.be/abc123XYZ_- now', 'https://youtu.be/abc123XYZ_-'],
    ['See (https://example.com/a?b=1).', 'https://example.com/a?b=1'],
    [
      'First https://a.example/x then https://b.example/y',
      'https://a.example/x',
    ],
  ])('finds the link in %s', (caption, expected) => {
    expect(extractLinkedInArticleUrl(caption)).toBe(expected);
  });

  it('returns null without a link', () => {
    expect(extractLinkedInArticleUrl('No link, just text')).toBeNull();
  });
});

describe('resolveLinkedInLinkPreview', () => {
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
      resolveLinkedInLinkPreview('https://example.com/post'),
    ).resolves.toEqual({
      description: 'Desc',
      imageUrl: 'https://example.com/cover.png',
      title: 'Real title',
      url: 'https://example.com/post',
    });
  });

  it('falls back to the title tag and the meta description', async () => {
    vi.mocked(safeFetch).mockResolvedValue(
      html(
        '<head><title>Plain title</title><meta name="description" content="Plain"></head>',
      ),
    );

    await expect(
      resolveLinkedInLinkPreview('https://example.com/'),
    ).resolves.toMatchObject({
      description: 'Plain',
      imageUrl: null,
      title: 'Plain title',
    });
  });

  it('uses the YouTube thumbnail of a short link when the page names no image', async () => {
    vi.mocked(safeFetch).mockResolvedValue(
      html('<head><meta property="og:title" content="Clip"></head>'),
    );

    await expect(
      resolveLinkedInLinkPreview('https://youtu.be/abc123XYZ_-'),
    ).resolves.toMatchObject({
      imageUrl: 'https://i.ytimg.com/vi/abc123XYZ_-/hqdefault.jpg',
    });
  });

  it('gives no preview for a page without a title, a non-HTML page or a failed fetch', async () => {
    vi.mocked(safeFetch).mockResolvedValueOnce(html('<head></head>'));
    await expect(
      resolveLinkedInLinkPreview('https://example.com/a'),
    ).resolves.toBeNull();

    vi.mocked(safeFetch).mockResolvedValueOnce(
      html('{"a":1}', 'application/json'),
    );
    await expect(
      resolveLinkedInLinkPreview('https://example.com/b'),
    ).resolves.toBeNull();

    vi.mocked(safeFetch).mockRejectedValueOnce(new Error('blocked'));
    await expect(
      resolveLinkedInLinkPreview('https://example.com/c'),
    ).resolves.toBeNull();
  });
});
