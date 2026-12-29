import {
  htmlToDevtoMarkdown,
  readDevtoAiDisclosureLevel,
  readDevtoCanonicalUrl,
  readDevtoCoverImageUrl,
  readDevtoOrganizationId,
  readDevtoTags,
} from '@api/services/integrations/publishers/devto-html-to-markdown.util';

describe('htmlToDevtoMarkdown', () => {
  it('keeps headings, links, lists, code blocks and images as Markdown', async () => {
    const markdown = await htmlToDevtoMarkdown(
      [
        '<h2>Intro</h2>',
        '<p>Read the <a href="https://example.com/docs">docs</a>.</p>',
        '<ul><li>One</li><li>Two</li></ul>',
        '<pre><code class="language-ts">const value = 1;</code></pre>',
        '<p><img alt="Cover" src="https://cdn.example.com/cover.png"></p>',
      ].join(''),
    );

    expect(markdown).toContain('## Intro');
    expect(markdown).toContain('[docs](https://example.com/docs)');
    expect(markdown).toMatch(/^- +One$/m);
    expect(markdown).toMatch(/^- +Two$/m);
    expect(markdown).toContain('```');
    expect(markdown).toContain('const value = 1;');
    expect(markdown).toContain('![Cover](https://cdn.example.com/cover.png)');
    expect(markdown).not.toMatch(/<\/?[a-z]/i);
  });

  it('does not send script markup or its text as Markdown', async () => {
    const markdown = await htmlToDevtoMarkdown(
      '<p>Hello</p><script>alert(1)</script>',
    );

    expect(markdown).toContain('Hello');
    expect(markdown).not.toContain('script');
    expect(markdown).not.toContain('alert');
  });

  it('keeps an example tag that lives inside a fenced code block', async () => {
    const markdown = await htmlToDevtoMarkdown(
      '<pre><code>&lt;div&gt;example&lt;/div&gt;</code></pre>',
    );

    expect(markdown).toContain('```');
    expect(markdown).toContain('<div>example</div>');
  });
});

describe('readDevtoTags', () => {
  it('keeps the first four alphanumeric tags', () => {
    expect(
      readDevtoTags('TypeScript, Web Dev, node, api, fifth, typescript'),
    ).toEqual(['typescript', 'webdev', 'node', 'api']);
  });

  it('returns nothing when the setting is empty', () => {
    expect(readDevtoTags(undefined)).toEqual([]);
    expect(readDevtoTags(' , , ')).toEqual([]);
  });
});

describe('readDevtoCanonicalUrl', () => {
  it('leaves Dev.to as the original when no URL is set', () => {
    expect(readDevtoCanonicalUrl(undefined)).toEqual({ url: undefined });
  });

  it('accepts an https URL and returns it normalized', () => {
    expect(
      readDevtoCanonicalUrl(' https://genfeed.ai/articles/my-post '),
    ).toEqual({ url: 'https://genfeed.ai/articles/my-post' });
  });

  it.each(['http://genfeed.ai/a', 'genfeed.ai/a', 'javascript:alert(1)'])(
    'reports %s instead of dropping it',
    (value) => {
      expect(readDevtoCanonicalUrl(value)).toEqual({
        error: 'Dev.to canonical URL must be a valid https URL',
      });
    },
  );
});

describe('readDevtoOrganizationId', () => {
  it('publishes as the author when no organization is set', () => {
    expect(readDevtoOrganizationId(undefined)).toEqual({
      organizationId: undefined,
    });
    expect(readDevtoOrganizationId('')).toEqual({ organizationId: undefined });
  });

  it.each([
    [16610, 16610],
    ['16610', 16610],
    [' 16610 ', 16610],
  ])('reads %p as organization %p', (value, expected) => {
    expect(readDevtoOrganizationId(value)).toEqual({
      organizationId: expected,
    });
  });

  it.each([0, -1, 1.5, 'genfeedai', '16610abc', true, Number.NaN])(
    'reports %p instead of publishing on the personal profile',
    (value) => {
      expect(readDevtoOrganizationId(value)).toEqual({
        error: 'Dev.to organization id must be a positive whole number',
      });
    },
  );
});

describe('readDevtoCoverImageUrl', () => {
  it('sends no cover when none is set', () => {
    expect(readDevtoCoverImageUrl(undefined)).toEqual({ url: undefined });
    expect(readDevtoCoverImageUrl('  ')).toEqual({ url: undefined });
  });

  it('reads an https URL', () => {
    expect(
      readDevtoCoverImageUrl(' https://cdn.genfeed.ai/assets/a.png '),
    ).toEqual({ url: 'https://cdn.genfeed.ai/assets/a.png' });
  });

  it.each(['http://cdn.genfeed.ai/a.png', 'cdn.genfeed.ai/a.png', 'data:x'])(
    'reports %p instead of publishing without the cover',
    (value) => {
      expect(readDevtoCoverImageUrl(value)).toEqual({
        error: 'Dev.to cover image URL must be a valid https URL',
      });
    },
  );
});

describe('readDevtoAiDisclosureLevel', () => {
  it('sends nothing when no level is chosen', () => {
    expect(readDevtoAiDisclosureLevel(undefined)).toEqual({ level: undefined });
    expect(readDevtoAiDisclosureLevel('')).toEqual({ level: undefined });
  });

  it.each(['no_ai', 'some_ai', 'fully_autonomous'])('reads %p', (level) => {
    expect(readDevtoAiDisclosureLevel(level)).toEqual({ level });
  });

  it.each(['not_disclosed', 'some-ai', 'AI'])(
    'reports %p instead of delivering without the chosen disclosure',
    (value) => {
      expect(readDevtoAiDisclosureLevel(value)).toEqual({
        error:
          'Dev.to AI disclosure must be one of: no_ai, some_ai, fully_autonomous',
      });
    },
  );
});
