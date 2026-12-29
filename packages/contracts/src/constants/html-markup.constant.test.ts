import { describe, expect, it } from 'vitest';
import {
  findHtmlBlocks,
  replaceHtmlBlocks,
  stripHtmlTags,
} from './html-markup.constant';

const HEADING_OPENING = /<h2\b/gi;
const headingClosing = () => /<\/h2\s*>/gi;

function bestOfThree(run: () => void): number {
  let best = Number.POSITIVE_INFINITY;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const startedAt = performance.now();
    run();
    best = Math.min(best, performance.now() - startedAt);
  }
  return best;
}

/** Quadratic work grows 16x between these sizes; linear work grows 4x. */
function expectLinearGrowth(run: (repeats: number) => void): void {
  const small = bestOfThree(() => run(8_000));
  const large = bestOfThree(() => run(32_000));
  expect(large).toBeLessThan(Math.max(small, 25) * 10);
}

describe('stripHtmlTags', () => {
  it.each([
    '',
    'plain text',
    '<p>Hello <strong>world</strong></p>',
    '<a href="https://genfeed.ai?a=1&b=2">link</a><br/>next',
    'a <> b',
    '<<p>>',
    'unclosed <p and a stray > later',
    'trailing <',
    '<p>\n<span\nclass="x">multi\nline</span></p>',
    '<!-- note -->kept',
  ])('matches /<[^>]+>/g on %j', (html) => {
    expect(stripHtmlTags(html)).toBe(html.replace(/<[^>]+>/g, ''));
    expect(stripHtmlTags(html, ' ')).toBe(html.replace(/<[^>]+>/g, ' '));
  });

  it('stays linear on openings that never close', () => {
    expectLinearGrowth((repeats) => {
      stripHtmlTags('<'.repeat(repeats));
    });
  });
});

describe('findHtmlBlocks', () => {
  it.each([
    '<h2>One</h2><p>body</p><h2 class="a">Two</h2 >',
    '<H2>Upper</H2>',
    '<h2>never closed',
    '<h2 <h2>nested opening</h2>',
    '<h2>a</h2><h2>b',
    '<h2x>not a heading</h2x>',
    'no tags at all',
  ])('matches the lazy regex on %j', (html) => {
    const pattern = /<h2\b[^>]*>([\s\S]*?)<\/h2\s*>/gi;
    expect(
      findHtmlBlocks(html, HEADING_OPENING, headingClosing).map(
        ({ inner }) => inner,
      ),
    ).toEqual([...html.matchAll(pattern)].map((match) => match[1]));
    expect(replaceHtmlBlocks(html, HEADING_OPENING, headingClosing, ' ')).toBe(
      html.replace(pattern, ' '),
    );
  });

  it('closes a comment and a paired element independently', () => {
    const html = 'a<!-- <script> -->b<script type="x">c</script>d<!--e';
    expect(
      replaceHtmlBlocks(
        html,
        /<!--|<(script|style)\b/gi,
        (name) => (name ? new RegExp(`</${name}\\s*>`, 'gi') : /-->/g),
        ' ',
      ),
    ).toBe('a b d<!--e');
  });

  it.each(['<h2 ', '<h2>'])(
    'stays linear on repeated unclosed %j',
    (opening) => {
      expectLinearGrowth((repeats) => {
        findHtmlBlocks(
          opening.repeat(repeats),
          HEADING_OPENING,
          headingClosing,
        );
      });
    },
  );
});
