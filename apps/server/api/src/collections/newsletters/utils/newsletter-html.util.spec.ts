import { renderNewsletterHtml } from '@api/collections/newsletters/utils/newsletter-html.util';

describe('renderNewsletterHtml', () => {
  it('renders Markdown to HTML', () => {
    const html = renderNewsletterHtml('# Weekly\n\nHello **readers**.');

    expect(html).toContain('<h1');
    expect(html).toContain('Weekly');
    expect(html).toContain('<strong>readers</strong>');
  });

  it('strips script content', () => {
    expect(renderNewsletterHtml('Hi <script>alert(1)</script>')).not.toContain(
      '<script',
    );
  });

  it('keeps absolute hosted images and drops relative or non-http image tags', () => {
    const html = renderNewsletterHtml(
      [
        '![Hosted](https://cdn.genfeed.ai/hero.png)',
        '![Relative](/uploads/local.png)',
        '![Protocol relative](//cdn.genfeed.ai/proto.png)',
        '<img src="data:image/png;base64,abc" alt="inline">',
        '<img src="mailto:test@example.com" alt="mail">',
      ].join('\n\n'),
    );

    expect(html).toContain('https://cdn.genfeed.ai/hero.png');
    expect(html).not.toContain('/uploads/local.png');
    expect(html).not.toContain('//cdn.genfeed.ai/proto.png');
    expect(html).not.toContain('alt="inline"');
    expect(html).not.toContain('mailto:test@example.com');
  });
});
