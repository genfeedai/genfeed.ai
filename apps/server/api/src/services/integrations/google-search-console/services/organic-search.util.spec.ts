import {
  searchOpportunities,
  searchTotals,
  searchWindows,
} from './organic-search.util';
import { inspectSearchHtml, isPropertyPage } from './search-page-audit.util';

const row = {
  query: 'restyle a photo',
  page: 'https://example.com/restyle',
  impressions: 100,
  clicks: 1,
  ctr: 0.01,
  position: 5,
  keys: [],
};
describe('Organic search findings', () => {
  it('compares adjacent inclusive windows without partial dates', () => {
    expect(searchWindows(7, new Date('2026-03-05T05:10Z'))).toEqual({
      startDate: '2026-02-24',
      endDate: '2026-03-02',
      previousStartDate: '2026-02-17',
      previousEndDate: '2026-02-23',
    });
  });
  it('weights positions by impressions and computes CTR from total clicks', () => {
    expect(
      searchTotals([
        row,
        { ...row, clicks: 19, position: 1, impressions: 300 },
      ]),
    ).toEqual({ impressions: 400, clicks: 20, ctr: 0.05, position: 2 });
    expect(searchTotals([]).position).toBe(0);
  });
  it('prioritizes observed losses and never treats omitted pages as zero', () => {
    expect(
      searchOpportunities([row], [row], [{ ...row, clicks: 12 }])[0],
    ).toMatchObject({
      reason: 'decline',
      previousClicks: 12,
      brief: expect.stringContaining(row.query),
    });
    expect(searchOpportunities([], [], [{ ...row, clicks: 12 }])).toEqual([]);
  });
  it('separates competing URLs, snippet issues and ranking opportunities', () => {
    expect(
      searchOpportunities(
        [row, { ...row, page: 'https://example.com/other' }],
        [],
        [],
      ),
    ).toMatchObject([
      { reason: 'overlap', competingPage: 'https://example.com/other' },
    ]);
    expect(searchOpportunities([row], [], [])[0]?.reason).toBe('ctr');
    expect(
      searchOpportunities([{ ...row, position: 14 }], [], [])[0]?.reason,
    ).toBe('ranking');
  });
  it('only samples pages under the selected domain or exact URL prefix', () => {
    expect(
      isPropertyPage('sc-domain:example.com', 'https://shop.example.com/a'),
    ).toBe(true);
    expect(
      isPropertyPage('sc-domain:example.com', 'https://notexample.com/a'),
    ).toBe(false);
    expect(isPropertyPage('https://example.com/blog/', row.page)).toBe(false);
    expect(isPropertyPage('sc-domain:example.com', 'file:///etc/hosts')).toBe(
      false,
    );
  });
  it('surfaces actionable metadata and crawl issues', () => {
    const result = inspectSearchHtml(
      row.page,
      '<title>Restyle</title><link rel="canonical" href="/other"><meta name="robots" content="noindex"><h1>Restyle</h1><a href="/blog">Blog</a><img src="a">',
    );
    expect(result.internalLinks).toBe(1);
    expect(result.issues).toEqual(
      expect.arrayContaining([
        'Canonical points elsewhere',
        'Missing description',
        'Noindex',
        'Missing image alt attribute',
      ]),
    );
  });
});
