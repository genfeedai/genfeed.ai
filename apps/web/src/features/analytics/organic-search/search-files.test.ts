import { expect, it } from 'vitest';
import { readCitations } from './search-files';

it('orders Bing grounding queries by citations without breaking quoted text', () => {
  expect(
    readCitations('Grounding Query,Citations\nsecond,8\n"first, query","1,250"')
      .rows,
  ).toMatchObject([
    { label: 'first, query', values: [1250] },
    { label: 'second', values: [8] },
  ]);
});
it('keeps Business Hub mentions and clicks separate', () => {
  expect(
    readCitations('Date,Mentions,Website Clicks\n2026-12-10,15,2').rows[0]
      .values,
  ).toMatchObject([15, 2]);
});
it('reads Clarity counts and preserves zero', () => {
  expect(
    readCitations('Page,Page Citations\n/a,0').rows[0].values,
  ).toMatchObject([0]);
});
it.each([
  'Page,Citations\n/a,',
  'Page,Clicks\n/a,-1',
  'Name,Count\n/a,2',
  'Query,Citations\n/a,1,2',
])('rejects ambiguous data %s', (csv) =>
  expect(() => readCitations(csv)).toThrow(),
);

it('keeps reported shares separate from counts and validates their range', () => {
  const result = readCitations(
    'Topic,Share of Authority,Page Citations\nArt,12.5%,72',
  );
  expect(result.metrics).toEqual(['share of authority (%)', 'page citations']);
  expect(result.rows[0].values).toEqual([12.5, 72]);
  expect(() => readCitations('Topic,Citation Share\nArt,101%')).toThrow();
});
it('ranks opportunity queries by competing citations even when our own count is zero', () => {
  const result = readCitations(
    'Opportunity Query,Competing Citations,Citations\na,4,0\nb,7,0',
  );
  expect(result.rows[0]).toMatchObject({ label: 'b', values: [7, 0] });
});
