import { describe, expect, it } from 'vitest';
import { htmlToPlainLines } from './html-to-plain-line';

describe('htmlToPlainLines', () => {
  it('drops tags and decodes entities', () => {
    expect(htmlToPlainLines('<p>Synthetic test &amp; demo&#39;s</p>')).toBe(
      "Synthetic test & demo's",
    );
  });

  it('puts each paragraph and line break on its own line', () => {
    expect(htmlToPlainLines('<p>One</p><p>Two<br>Three</p>')).toBe(
      'One\nTwo\nThree',
    );
  });

  it('does not re-open escaped markup', () => {
    expect(htmlToPlainLines('&lt;p&gt;literal&lt;/p&gt; &amp;lt;')).toBe(
      '<p>literal</p> &lt;',
    );
  });

  it('keeps plain text and unknown entities as they are', () => {
    expect(htmlToPlainLines('Plain &unknown; text')).toBe(
      'Plain &unknown; text',
    );
    expect(htmlToPlainLines(undefined)).toBe('');
  });
});
