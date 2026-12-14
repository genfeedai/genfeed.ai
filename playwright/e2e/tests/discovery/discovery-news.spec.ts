import type { INewsItem, INewsRadar } from '@genfeedai/contracts/interfaces';
import { expect, test } from '../../fixtures/auth.fixture';
import { brandPath } from '../../utils/app-chrome';

function story(
  id: string,
  title: string,
  origin: INewsItem['origin'],
  matchedTerms: string[],
): INewsItem {
  return {
    id,
    matchedTerms,
    origin,
    publishedAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
    sourceName: origin === 'rss' ? 'Roasters Weekly' : 'Daily Business',
    summary: 'What changed, who it affects and what happens next.',
    title,
    url: `https://news.example/${id}`,
  };
}

const RADAR: INewsRadar = {
  items: [
    story('harvest', 'Arabica prices fall after a record harvest', 'search', [
      'coffee',
      'harvest',
    ]),
    story('labels', 'New origin labels arrive for roasted coffee', 'rss', [
      'coffee',
    ]),
    story('cafes', 'Independent cafes add evening menus', 'search', ['coffee']),
  ],
  summary: { feedCount: 1, nicheTerms: ['coffee', 'harvest'], totalItems: 3 },
};

test('Discovery news drafts a post from a story and links to its approval', async ({
  authenticatedPage: page,
}) => {
  const drafted: unknown[] = [];
  await page.route('**/v1/news?**', (route) => route.fulfill({ json: RADAR }));
  await page.route('**/v1/news/draft-posts', (route) => {
    drafted.push(route.request().postDataJSON());
    return route.fulfill({
      json: { kind: 'post', postId: 'post-news-1', turboRunId: 'run-news-1' },
    });
  });

  await page.goto(brandPath('/discovery/news'));

  const cards = page.getByRole('main').getByRole('article');
  await expect(cards).toHaveCount(3);
  await expect(cards.first()).toContainText('Arabica prices fall');

  await cards.first().getByRole('button', { name: 'Draft post' }).click();

  await expect(
    cards.first().locator('a[href*="/publishing/approvals/run-news-1"]'),
  ).toBeVisible();
  expect(drafted).toEqual([
    expect.objectContaining({
      title: 'Arabica prices fall after a record harvest',
      url: 'https://news.example/harvest',
    }),
  ]);
});
