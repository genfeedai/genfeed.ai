import {
  type ArticleCreateDraftRequest,
  convertToXArticleDraft,
  extractArticleImageUrls,
  validateXArticleDraftRequest,
  XArticleValidationError,
} from './x-article-content-state.util';

describe('x-article-content-state.util', () => {
  describe('convertToXArticleDraft (HTML)', () => {
    it('maps headings, paragraphs, lists, blockquotes, and dividers accurately', () => {
      const html = `
        <h1>Main Heading</h1>
        <h2>Section Heading</h2>
        <h3>Subheading</h3>
        <h4>Deep Heading</h4>
        <p>Intro paragraph.</p>
        <ul>
          <li>First bullet</li>
          <li>Second bullet</li>
        </ul>
        <ol>
          <li>Step one</li>
          <li>Step two</li>
        </ol>
        <blockquote><p>A memorable pull quote.</p></blockquote>
        <hr />
      `;

      const draft = convertToXArticleDraft({
        content: html,
        title: 'Shipping Native X Articles',
      });

      expect(draft.title).toBe('Shipping Native X Articles');
      expect(draft.cover_media).toBeUndefined();
      expect(draft.content_state.blocks).toEqual([
        { text: 'Main Heading', type: 'header-one' },
        { text: 'Section Heading', type: 'header-one' },
        { text: 'Subheading', type: 'header-two' },
        { text: 'Deep Heading', type: 'header-two' },
        { text: 'Intro paragraph.', type: 'unstyled' },
        { text: 'First bullet', type: 'unordered-list-item' },
        { text: 'Second bullet', type: 'unordered-list-item' },
        { text: 'Step one', type: 'ordered-list-item' },
        { text: 'Step two', type: 'ordered-list-item' },
        { text: 'A memorable pull quote.', type: 'blockquote' },
        {
          entity_ranges: [{ key: 0, length: 1, offset: 0 }],
          text: ' ',
          type: 'atomic',
        },
      ]);
      expect(draft.content_state.entities).toEqual([
        {
          key: '0',
          value: {
            data: {},
            mutability: 'immutable',
            type: 'divider',
          },
        },
      ]);
    });

    it('preserves inline styles (bold, italic, strikethrough) and link entities with exact offsets', () => {
      const html =
        '<p>  Hello <strong>bold</strong>, <em>italic</em>, <strong><em>both</em></strong>, <del>old</del>, and <a href="https://genfeed.ai/docs">Genfeed Docs</a>.  </p>';

      const draft = convertToXArticleDraft({
        content: html,
        title: 'Inline Formatting',
      });

      expect(draft.content_state.blocks).toHaveLength(1);
      const block = draft.content_state.blocks[0];
      expect(block.text).toBe(
        'Hello bold, italic, both, old, and Genfeed Docs.',
      );
      expect(block.inline_style_ranges).toEqual([
        { length: 4, offset: 6, style: 'bold' },
        { length: 6, offset: 12, style: 'italic' },
        { length: 4, offset: 20, style: 'bold' },
        { length: 4, offset: 20, style: 'italic' },
        { length: 3, offset: 26, style: 'strikethrough' },
      ]);
      expect(block.entity_ranges).toEqual([{ key: 0, length: 12, offset: 35 }]);
      expect(draft.content_state.entities).toEqual([
        {
          key: '0',
          value: {
            data: { url: 'https://genfeed.ai/docs' },
            mutability: 'mutable',
            type: 'link',
          },
        },
      ]);
    });

    it('drops unsafe javascript: links and script tags while keeping safe text', () => {
      const html =
        '<script>alert(1)</script><p>Read <a href="javascript:alert(1)">this</a> safely.</p>';

      const draft = convertToXArticleDraft({
        content: html,
        title: 'Safe Content',
      });

      expect(draft.content_state.blocks).toEqual([
        { text: 'Read this safely.', type: 'unstyled' },
      ]);
      expect(draft.content_state.entities).toEqual([]);
    });

    it('keeps a placeholder that only looks like a tag', () => {
      const draft = convertToXArticleDraft({
        content: 'Send it to <your-name> today.',
        title: 'Placeholder',
      });

      expect(draft.content_state.blocks[0]?.text).toBe(
        'Send it to <your-name> today.',
      );
    });

    it('converts code blocks and HTML tables into markdown entities', () => {
      const html = `
        <pre><code class="language-ts">const ok = true;\nconsole.log(ok);</code></pre>
        <table>
          <thead><tr><th>Endpoint</th><th>Method</th></tr></thead>
          <tbody><tr><td>/2/articles/draft</td><td>POST</td></tr></tbody>
        </table>
      `;

      const draft = convertToXArticleDraft({
        content: html,
        title: 'Code and Tables',
      });

      expect(draft.content_state.blocks).toEqual([
        {
          entity_ranges: [{ key: 0, length: 1, offset: 0 }],
          text: ' ',
          type: 'atomic',
        },
        {
          entity_ranges: [{ key: 1, length: 1, offset: 0 }],
          text: ' ',
          type: 'atomic',
        },
      ]);
      expect(draft.content_state.entities).toEqual([
        {
          key: '0',
          value: {
            data: {
              markdown: '```ts\nconst ok = true;\nconsole.log(ok);\n```',
            },
            mutability: 'mutable',
            type: 'markdown',
          },
        },
        {
          key: '1',
          value: {
            data: {
              markdown:
                '| Endpoint | Method |\n| --- | --- |\n| /2/articles/draft | POST |',
            },
            mutability: 'mutable',
            type: 'markdown',
          },
        },
      ]);
    });

    it('keeps a backslash before a pipe inside one table cell', () => {
      const draft = convertToXArticleDraft({
        content: String.raw`<table><tr><th>a\|b</th></tr><tr><td>C:\tmp</td></tr></table>`,
        title: 'Escapes',
      });

      expect(draft.content_state.entities[0]?.value.data).toEqual({
        markdown: [
          String.raw`| a\\\|b |`,
          '| --- |',
          String.raw`| C:\\tmp |`,
        ].join('\n'),
      });
    });

    it('attaches cover_media and inline image entities when media IDs are resolved', () => {
      const html = `
        <p>Before image</p>
        <figure>
          <img src="https://cdn.example.com/chart.png" alt="Fallback alt" />
          <figcaption>Revenue chart</figcaption>
        </figure>
        <p>Inline <img src="https://cdn.example.com/inline.jpg" alt="Inline shot" /> after.</p>
      `;

      const urls = extractArticleImageUrls(html);
      expect(urls).toEqual([
        'https://cdn.example.com/chart.png',
        'https://cdn.example.com/inline.jpg',
      ]);

      const draft = convertToXArticleDraft({
        content: html,
        coverMediaId: 'media-cover-1',
        inlineMediaIds: new Map([
          ['https://cdn.example.com/chart.png', 'media-inline-1'],
          ['https://cdn.example.com/inline.jpg', 'media-inline-2'],
        ]),
        title: 'Illustrated Article',
      });

      expect(draft.cover_media).toEqual({
        media_category: 'tweet_image',
        media_id: 'media-cover-1',
      });
      expect(draft.content_state.blocks).toEqual([
        { text: 'Before image', type: 'unstyled' },
        {
          entity_ranges: [{ key: 0, length: 1, offset: 0 }],
          text: ' ',
          type: 'atomic',
        },
        { text: 'Inline', type: 'unstyled' },
        {
          entity_ranges: [{ key: 1, length: 1, offset: 0 }],
          text: ' ',
          type: 'atomic',
        },
        { text: 'after.', type: 'unstyled' },
      ]);
      expect(draft.content_state.entities).toEqual([
        {
          key: '0',
          value: {
            data: {
              caption: 'Revenue chart',
              media_items: [
                {
                  media_category: 'tweet_image',
                  media_id: 'media-inline-1',
                },
              ],
            },
            mutability: 'immutable',
            type: 'image',
          },
        },
        {
          key: '1',
          value: {
            data: {
              caption: 'Inline shot',
              media_items: [
                {
                  media_category: 'tweet_image',
                  media_id: 'media-inline-2',
                },
              ],
            },
            mutability: 'immutable',
            type: 'image',
          },
        },
      ]);
    });
  });

  describe('convertToXArticleDraft (Markdown)', () => {
    it('converts GFM Markdown with headings, inline formatting, lists, code, tables, and dividers', () => {
      const markdown = [
        '## Launch Overview',
        '',
        'Write **bold** and *italic* with a [link](https://x.com).',
        '',
        '- Bullet A',
        '- Bullet B',
        '',
        '---',
        '',
        '```js',
        'export const ready = true;',
        '```',
        '',
        '| Plan | Articles |',
        '| --- | --- |',
        '| Premium | Yes |',
      ].join('\n');

      const draft = convertToXArticleDraft({
        content: markdown,
        title: 'Markdown Source',
      });

      expect(draft.content_state.blocks.map((block) => block.type)).toEqual([
        'header-one',
        'unstyled',
        'unordered-list-item',
        'unordered-list-item',
        'atomic',
        'atomic',
        'atomic',
      ]);
      expect(
        draft.content_state.entities.map((entity) => entity.value.type),
      ).toEqual(['link', 'divider', 'markdown', 'markdown']);
    });
  });

  describe('validateXArticleDraftRequest', () => {
    it('rejects empty title or empty body', () => {
      expect(() =>
        convertToXArticleDraft({ content: '<p>Body</p>', title: '   ' }),
      ).toThrow(XArticleValidationError);

      expect(() =>
        convertToXArticleDraft({ content: '   ', title: 'Valid Title' }),
      ).toThrow(XArticleValidationError);
    });

    it('rejects extra unknown keys (additionalProperties: false)', () => {
      const payload = {
        content_state: {
          blocks: [{ text: 'Hello', type: 'unstyled' }],
          entities: [],
        },
        extraField: true,
        title: 'Strict Check',
      } as unknown as ArticleCreateDraftRequest;

      expect(() => validateXArticleDraftRequest(payload)).toThrow(
        XArticleValidationError,
      );
    });

    it('rejects out-of-bounds inline style or missing entity references', () => {
      expect(() =>
        validateXArticleDraftRequest({
          content_state: {
            blocks: [
              {
                inline_style_ranges: [{ length: 10, offset: 2, style: 'bold' }],
                text: 'Hi',
                type: 'unstyled',
              },
            ],
            entities: [],
          },
          title: 'Bad Range',
        }),
      ).toThrow(XArticleValidationError);

      expect(() =>
        validateXArticleDraftRequest({
          content_state: {
            blocks: [
              {
                entity_ranges: [{ key: 3, length: 2, offset: 0 }],
                text: 'Hi',
                type: 'unstyled',
              },
            ],
            entities: [],
          },
          title: 'Missing Entity',
        }),
      ).toThrow(XArticleValidationError);
    });

    it('rejects combined markdown entities exceeding the 10,000 weighted character ceiling', () => {
      const oversizedCode = 'a'.repeat(10_050);
      expect(() =>
        convertToXArticleDraft({
          content: `<pre><code>${oversizedCode}</code></pre>`,
          title: 'Huge Code Block',
        }),
      ).toThrow(XArticleValidationError);
    });
  });
});
