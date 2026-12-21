import {
  assertArticleIsReaderCopy,
  findArticleProcessNote,
  findLegacyArticleLink,
} from '@api/collections/articles/utils/article-reader-copy.util';
import { BadRequestException } from '@nestjs/common';

describe('findArticleProcessNote', () => {
  it('finds the section that leaked into the tokens article', () => {
    const html = [
      '<h2>Where we are going</h2><p>Prices step up.</p>',
      '<h2>What we could not verify</h2>',
      "<ul><li>OpenAI's pricing page blocked automated access.</li></ul>",
      '<h2>Sources</h2><ul><li>Anthropic</li></ul>',
    ].join('\n');

    expect(findArticleProcessNote(html)).toBe(
      'the section "What we could not verify"',
    );
  });

  it.each([
    ['<h3>What I couldn&#x27;t verify</h3>', "What I couldn't verify"],
    ['<h2><strong>Research notes</strong></h2>', 'Research notes'],
    ['<h2>Unverified claims</h2>', 'Unverified claims'],
    ['<h2>What&nbsp;we could not verify</h2>', 'What we could not verify'],
    ['<h2>What we couldn&#8217;t verify</h2>', 'What we couldn’t verify'],
    ['<h2>Limitations of this research</h2>', 'Limitations of this research'],
  ])('finds the heading in %s', (html, heading) => {
    expect(findArticleProcessNote(html)).toBe(`the section "${heading}"`);
  });

  it.each([
    [
      '<p>[TODO: optional. One real thing from your own last month.]</p>',
      '[TODO: optional. One real thing from your own last month.]',
    ],
    ['<p><strong>Watch the video: [VIDEO LINK]</strong></p>', '[VIDEO LINK]'],
    ['<p>Insert [INSERT CHART HERE] below.</p>', '[INSERT CHART HERE]'],
    ['<p>[<strong>TODO</strong>]</p>', '[TODO]'],
    ['<p>&#91;VIDEO LINK&#93;</p>', '[VIDEO LINK]'],
  ])('finds the placeholder in %s', (html, placeholder) => {
    expect(findArticleProcessNote(html)).toBe(`the placeholder ${placeholder}`);
  });

  it('leaves reader copy that talks about checking and limits alone', () => {
    const html = [
      '<h2>Where it stops</h2><p>It is short-form.</p>',
      '<h2>How we checked the prices</h2><p>Each one comes from the vendor page.</p>',
      '<pre><code>Keep [CORNER] empty for the channel mark.</code></pre>',
      '<p>Replace [CORNER] with wherever your own mark goes.</p>',
    ].join('\n');

    expect(findArticleProcessNote(html)).toBeUndefined();
  });

  it.each([[undefined], [null], ['']])('accepts empty content %j', (html) => {
    expect(findArticleProcessNote(html)).toBeUndefined();
  });
});

describe('assertArticleIsReaderCopy', () => {
  it('names the part to remove in a BadRequestException', () => {
    expect(() =>
      assertArticleIsReaderCopy('<h2>What we could not verify</h2><p>x</p>'),
    ).toThrow(BadRequestException);
    expect(() =>
      assertArticleIsReaderCopy('<h2>What we could not verify</h2><p>x</p>'),
    ).toThrow('remove the section "What we could not verify"');
  });

  it('passes clean copy', () => {
    expect(() =>
      assertArticleIsReaderCopy('<h2>Sources</h2><p>Anthropic</p>'),
    ).not.toThrow();
  });
});

describe('findLegacyArticleLink', () => {
  it.each([
    [
      '<a href="https://genfeed.ai/articles/how-credits-and-billing-work">x</a>',
      'https://genfeed.ai/articles/how-credits-and-billing-work',
    ],
    [
      "<a href='https://www.genfeed.ai/articles/a-b'>x</a>",
      'https://www.genfeed.ai/articles/a-b',
    ],
    [
      '<a href="http://genfeed.ai/articles/a-b#top">x</a>',
      'http://genfeed.ai/articles/a-b',
    ],
    ['<a href="/articles/a-b">x</a>', '/articles/a-b'],
    ['<a href="//genfeed.ai/articles/a-b">x</a>', '//genfeed.ai/articles/a-b'],
    ['<a href=/articles/a-b>x</a>', '/articles/a-b'],
    [
      '<a href=https://genfeed.ai/articles/a-b>x</a>',
      'https://genfeed.ai/articles/a-b',
    ],
    ['<a href="&#47;articles&#x2F;a-b">x</a>', '/articles/a-b'],
    ['<a class="x" HREF = "/articles/a-b">x</a>', '/articles/a-b'],
  ])('finds the retired path in %s', (html, link) => {
    expect(findLegacyArticleLink(html)).toBe(link);
  });

  it.each([
    '<a href="https://genfeed.ai/@genfeedai/articles/how-credits-and-billing-work">x</a>',
    '<a href="/@genfeedai/articles/a-b">x</a>',
    '<a href="https://other.example/articles/a-b">x</a>',
    '<a href="https://genfeed.ai/pricing">x</a>',
    '<a href=//other.example/articles/a-b>x</a>',
    '<a href=/@genfeedai/articles/a-b>x</a>',
    '<p>Plain text about genfeed.ai/articles/a-b with no link.</p>',
  ])('leaves %s alone', (html) => {
    expect(findLegacyArticleLink(html)).toBeUndefined();
  });

  it.each([[undefined], [null], ['']])('accepts empty content %j', (html) => {
    expect(findLegacyArticleLink(html)).toBeUndefined();
  });
});

describe('assertArticleIsReaderCopy and retired article links', () => {
  it('refuses a link to the retired path and names the replacement', () => {
    const html =
      '<p>See <a href="https://genfeed.ai/articles/getting-started">the guide</a>.</p>';

    expect(() => assertArticleIsReaderCopy(html)).toThrow(BadRequestException);
    expect(() => assertArticleIsReaderCopy(html)).toThrow(
      'cannot link to https://genfeed.ai/articles/getting-started',
    );
  });

  it('accepts the creator-profile path', () => {
    expect(() =>
      assertArticleIsReaderCopy(
        '<a href="https://genfeed.ai/@genfeedai/articles/getting-started">x</a>',
      ),
    ).not.toThrow();
  });
});

describe('long article navigation', () => {
  const prose = `<p>${'word '.repeat(401)}</p>`;
  it('leaves short posts alone and requires distinct section labels for long prose', () => {
    expect(() => assertArticleIsReaderCopy('word '.repeat(400))).not.toThrow();
    for (const prefix of [
      '',
      '<h2> </h2><h2>Costs</h2>',
      '<h2>Costs</h2><h2><b>costs</b></h2>',
      '<h3>One</h3><h3>Two</h3>',
    ]) {
      expect(() => assertArticleIsReaderCopy(prefix + prose)).toThrow(/H2/);
    }
    expect(() =>
      assertArticleIsReaderCopy(
        `<h2 id="costs">Costs</h2><h2>Demand</h2>${prose}`,
      ),
    ).not.toThrow();
  });
});

describe('findArticleProcessNote on malformed markup', () => {
  function bestOfThree(html: string): number {
    let best = Number.POSITIVE_INFINITY;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const startedAt = performance.now();
      findArticleProcessNote(html);
      best = Math.min(best, performance.now() - startedAt);
    }
    return best;
  }

  // The old placeholder pattern grew with the cube of the input, so its sizes
  // are smaller.
  it.each([
    ['<', 4_000],
    ['<h2>', 4_000],
    ['<h2 ', 4_000],
    ['[TODO', 4_000],
    ['[INSERT', 150],
  ])(
    'stays linear on repeated unclosed %j',
    (opening, repeats) => {
      const small = bestOfThree(opening.repeat(repeats));
      const large = bestOfThree(opening.repeat(repeats * 4));

      // Quadratic work grows 16x between these sizes; linear work grows 4x.
      expect(large).toBeLessThan(Math.max(small, 25) * 10);
    },
    120_000,
  );

  it('names a placeholder up to its first closing bracket', () => {
    expect(findArticleProcessNote('<p>a [INSERT [CHART] HERE] b</p>')).toBe(
      'the placeholder [INSERT [CHART]',
    );
  });
});
