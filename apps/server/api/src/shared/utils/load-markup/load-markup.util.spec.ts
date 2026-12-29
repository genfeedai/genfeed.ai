import { loadMarkup } from './load-markup.util';

describe('loadMarkup', () => {
  it('uses HTML document parsing by default and preserves XML case on request', () => {
    const html = loadMarkup('<TITLE>A &amp; B</TITLE>');
    expect(html('html > head > title').text()).toBe('A & B');

    const xml = loadMarkup('<Feed><Item id="1"/></Feed>', { xml: true });
    expect(xml('Feed > Item').attr('id')).toBe('1');
    expect(xml('feed > item')).toHaveLength(0);
    expect(xml('html')).toHaveLength(0);
  });
});
