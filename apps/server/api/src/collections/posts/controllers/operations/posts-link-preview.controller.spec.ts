import { PostsLinkPreviewController } from '@api/collections/posts/controllers/operations/posts-link-preview.controller';
import { LinkPreviewQueryDto } from '@api/collections/posts/dto/link-preview-query.dto';
import { safeFetch } from '@libs/security/destination-guard';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

vi.mock('@libs/security/destination-guard', () => ({ safeFetch: vi.fn() }));

describe('PostsLinkPreviewController', () => {
  const controller = new PostsLinkPreviewController();

  it('returns the card the page shares', async () => {
    vi.mocked(safeFetch).mockResolvedValue(
      new Response(
        '<head><meta property="og:title" content="Launch notes"><meta property="og:image" content="/cover.png"></head>',
        { headers: { 'content-type': 'text/html' } },
      ),
    );

    await expect(
      controller.getLinkPreview({ url: 'https://example.com/launch' }),
    ).resolves.toEqual({
      preview: {
        description: null,
        imageUrl: 'https://example.com/cover.png',
        title: 'Launch notes',
        url: 'https://example.com/launch',
      },
    });
  });

  it('answers with no card when the destination is refused', async () => {
    vi.mocked(safeFetch).mockRejectedValue(new Error('blocked destination'));

    await expect(
      controller.getLinkPreview({ url: 'https://internal.example.com' }),
    ).resolves.toEqual({ preview: null });
  });

  it.each([
    ['https://example.com/launch', true],
    ['http://example.com', true],
    ['example.com', false],
    ['file:///etc/passwd', false],
    ['javascript:alert(1)', false],
    ['http://localhost:3000', false],
    ['', false],
  ])('validates %s as %s', async (url, isValid) => {
    const errors = await validate(
      plainToInstance(LinkPreviewQueryDto, { url }),
    );
    expect(errors.length === 0).toBe(isValid);
  });
});
