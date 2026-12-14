import {
  extractTrackedLinks,
  markdownToPlainText,
  personalizeNewsletterEmail,
  previewMarkdown,
  renderNewsletterEmail,
} from '@api/collections/newsletter-sends/utils/newsletter-email-template.util';
import { describe, expect, it } from 'vitest';

const footer = {
  attributionUrl: 'https://genfeed.ai/?utm_source=newsletter-footer',
  footerText: 'You get this because you subscribed.',
  isAttributionEnabled: true,
  postalAddress: '1 Market St, San Francisco',
  senderName: 'Field Notes',
};

describe('newsletter email template', () => {
  it('tracks each distinct web link once and leaves mailto links alone', () => {
    expect(
      extractTrackedLinks(
        '<a href="https://a.test/x?y=1&amp;z=2">A</a> <a href="https://a.test/x?y=1&z=2">again</a> <a href="mailto:hi@a.test">mail</a>',
      ),
    ).toEqual({
      html: '<a href="{{link:0}}">A</a> <a href="{{link:0}}">again</a> <a href="mailto:hi@a.test">mail</a>',
      links: ['https://a.test/x?y=1&z=2'],
    });
  });

  it('renders the brand, body, footer and attribution with placeholders kept', () => {
    const template = renderNewsletterEmail(
      { label: 'Field <Notes>', primaryColor: '#123456' },
      {
        bodyHtml: '<p>Read <a href="https://blog.test/post">the post</a></p>',
        bodyText: 'Read the post (https://blog.test/post)',
        title: 'Issue 1',
        webUrl: 'https://api.test/v1/public/newsletter/issues/abc',
      },
      footer,
    );

    expect(template.links).toEqual(['https://blog.test/post']);
    expect(template.html).toContain('Field &lt;Notes&gt;');
    expect(template.html).toContain('href="{{link:0}}"');
    expect(template.html).toContain('{{unsubscribeUrl}}');
    expect(template.html).toContain('1 Market St, San Francisco');
    expect(template.html).toContain('Sent with Genfeed');
    expect(template.html).not.toContain('https://blog.test/post');
    expect(template.text).toContain('{{unsubscribeUrl}}');
  });

  it('drops the attribution when the brand turned it off', () => {
    const template = renderNewsletterEmail(
      { label: 'Field Notes' },
      { bodyHtml: '<p>Hi</p>', bodyText: 'Hi', title: 'Issue 1' },
      { ...footer, isAttributionEnabled: false },
    );

    expect(template.html).not.toContain('Sent with Genfeed');
    expect(template.text).not.toContain('Sent with Genfeed');
  });

  it('renders logo, banner, brand colors, web-safe font stack and safe fallbacks', () => {
    const branded = renderNewsletterEmail(
      {
        backgroundColor: '#101418',
        bannerUrl: 'https://api.test/v1/public/newsletter/brands/b1/banner',
        fontFamily: 'MONTSERRAT_BOLD',
        label: 'Acme Weekly',
        logoUrl: 'https://api.test/v1/public/newsletter/brands/b1/logo',
        primaryColor: '#FACC15',
        secondaryColor: '#0EA5E9',
      },
      {
        bodyHtml:
          '<h2>Highlights</h2><p>Read <a href="https://acme.test/post">now</a>.</p><blockquote>A quote</blockquote><img src="https://cdn.acme.test/photo.jpg" alt="Photo"><img src="/relative.png" alt="Broken">',
        bodyText: 'Highlights\n\nRead now (https://acme.test/post).',
        cta: { label: 'Read full issue', url: 'https://acme.test/issue-1' },
        title: 'Spring Dispatch',
        webUrl: 'https://api.test/v1/public/newsletter/issues/issue-1',
      },
      footer,
    );

    expect(branded.html).toContain(
      'src="https://api.test/v1/public/newsletter/brands/b1/logo"',
    );
    expect(branded.html).toContain(
      'src="https://api.test/v1/public/newsletter/brands/b1/banner"',
    );
    expect(branded.html).toContain('background:#101418');
    expect(branded.html).toContain('background:#FACC15');
    // High-contrast dark label on light yellow CTA button
    expect(branded.html).toContain('color:#111111');
    // Secondary color used as accent
    expect(branded.html).toContain('#0EA5E9');
    // Web-safe font stack mapped from brand fontFamily
    expect(branded.html).toContain("'Montserrat'");
    expect(branded.html).toContain('sans-serif');
    // Inline styles on body elements and non-absolute body images stripped
    expect(branded.html).toContain('<p style=');
    expect(branded.html).toContain('src="https://cdn.acme.test/photo.jpg"');
    expect(branded.html).not.toContain('/relative.png');
    // Dark mode support for mail clients and in-app preview toggle
    expect(branded.html).toContain(
      '<meta name="color-scheme" content="light dark">',
    );
    expect(branded.html).toContain('@media (prefers-color-scheme: dark)');
    expect(branded.html).toContain('[data-gf-theme="dark"]');
    // Distinct brand name and sender name both appear in footer HTML and plain text
    expect(branded.html).toContain('Field Notes');
    expect(branded.html).toContain('Acme Weekly');
    expect(branded.text).toContain('Field Notes');
    expect(branded.text).toContain('Acme Weekly');
    // Attribution link carries the source tag URL in both HTML and plain text
    expect(branded.html).toContain(
      'https://genfeed.ai/?utm_source=newsletter-footer',
    );
    expect(branded.text).toContain(
      'Sent with Genfeed: https://genfeed.ai/?utm_source=newsletter-footer',
    );

    const fallback = renderNewsletterEmail(
      {
        backgroundColor: 'transparent',
        bannerUrl: '/relative/banner.png',
        fontFamily: 'Evil"; background:red',
        label: 'Plain Brand',
        logoUrl: 'javascript:alert(1)',
        primaryColor: 'not-a-color',
        secondaryColor: 'invalid',
      },
      {
        bodyHtml: '<p>Hello</p>',
        bodyText: 'Hello',
        title: 'Fallback Issue',
      },
      { ...footer, senderName: 'Plain Brand' },
    );

    expect(fallback.html).not.toContain('/relative/banner.png');
    expect(fallback.html).not.toContain('javascript:alert(1)');
    expect(fallback.html).not.toContain('Evil');
    expect(fallback.html).toContain('background:#F4F4F5');
    expect(fallback.html).toContain(
      "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif",
    );
    // Avoid duplicating brand name in footer when senderName matches brand.label
    expect(fallback.text.match(/Plain Brand/g)).toHaveLength(1);
  });

  it('omits unsubscribe and view-in-browser links on the web version', () => {
    const template = renderNewsletterEmail(
      { label: 'Field Notes' },
      {
        bodyHtml: '<p>Hi</p>',
        bodyText: 'Hi',
        isWebVersion: true,
        title: 'Web Issue',
        webUrl: 'https://api.test/v1/public/newsletter/issues/abc',
      },
      footer,
    );

    expect(template.html).not.toContain('Unsubscribe');
    expect(template.html).not.toContain('View in browser');
    expect(template.text).not.toContain('Unsubscribe:');
  });

  it("fills one recipient's unsubscribe and tracked links, escaped", () => {
    expect(
      personalizeNewsletterEmail(
        {
          html: '<a href="{{link:0}}">x</a><a href="{{unsubscribeUrl}}">u</a>',
          text: 'Unsubscribe: {{unsubscribeUrl}}',
        },
        {
          linkUrl: (index) => `https://api.test/c/${index}?a=1&b=2`,
          unsubscribeUrl: 'https://api.test/u/tok',
        },
      ),
    ).toEqual({
      html: '<a href="https://api.test/c/0?a=1&amp;b=2">x</a><a href="https://api.test/u/tok">u</a>',
      text: 'Unsubscribe: https://api.test/u/tok',
    });
  });

  it('cuts a gated preview on a paragraph boundary', () => {
    expect(previewMarkdown('First.\n\nSecond.\n\nThird.', 14)).toBe(
      'First.\n\nSecond.',
    );
  });

  it('turns Markdown into readable plain text without corrupting URLs or leaking HTML', () => {
    expect(
      markdownToPlainText(
        [
          '# Title',
          '',
          'See **[the_post](https://a.test/my_article?utm_source=email)** and _emphasis_.',
          '',
          '```ts',
          'const my_var = 1;',
          '```',
          '',
          'Safe <script>alert(1)</script> <b>text</b>.',
        ].join('\n'),
      ),
    ).toBe(
      [
        'Title',
        '',
        'See the_post (https://a.test/my_article?utm_source=email) and emphasis.',
        '',
        'const my_var = 1;',
        '',
        'Safe text.',
      ].join('\n'),
    );
  });
});
