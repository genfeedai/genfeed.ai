import { describe, expect, it } from 'vitest';
import { articleBodyToHtml } from './article-body.helper';

describe('articleBodyToHtml', () => {
  it('renders Markdown headings, tables, emphasis and code', () => {
    const html = articleBodyToHtml(
      'Intro *now*.\n\n## Heading\n\n| A | B |\n|---|---:|\n| 1 | 2 |\n\n```text\nclip-<shot_id>.png\n- keep\n```',
    );

    expect(html).toContain('<p>Intro <em>now</em>.</p>');
    expect(html).toContain('<h2>Heading</h2>');
    expect(html).toContain('<td>1</td>');
    expect(html).toContain('clip-&lt;shot_id&gt;.png\n- keep');
  });

  it('keeps a placeholder outside code as text', () => {
    expect(articleBodyToHtml('Use <your-name> here')).toContain(
      'Use &lt;your-name> here',
    );
  });

  it('returns HTML exactly as the editor wrote it', () => {
    const html = '<h2>Heading</h2><p>One<br>Two</p>';
    expect(articleBodyToHtml(html)).toBe(html);
  });

  it('returns an empty string for an empty body', () => {
    expect(articleBodyToHtml(' \n')).toBe('');
    expect(articleBodyToHtml(null)).toBe('');
  });
});
