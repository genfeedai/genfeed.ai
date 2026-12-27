import { TurboRunItemStatus } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { Page } from '@playwright/test';
import { mockActiveSubscription } from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { brandPath } from '../../utils/app-chrome';
import { assertNoErrorBoundaryFallback } from '../../utils/route-assertions';

/**
 * Approvals (#14782): one piece at a time, readable in full, with the decision
 * always in reach, and every piece as a card one click away.
 */

const ROUTE = brandPath(APP_ROUTES.PUBLISHING.APPROVALS);
const LAST_LINE = 'Pick one hour this week and write the first five.';

const ARTICLE = [
  '<p>Most brands do not run out of ideas. They run out of time to turn an idea into something they would sign.</p>',
  '<h2>Start from what already worked</h2>',
  ...Array.from(
    { length: 6 },
    (_, index) =>
      `<p>Step ${index + 1}. Look at the ten posts that did best in the last three months. Write down the opening line of each one, what it promised, and whether the post kept the promise. The pattern is usually visible after five.</p>`,
  ),
  '<h2>Say no quickly</h2>',
  '<ul><li>Refuse anything that could come from any brand.</li><li>Say why in two words.</li><li>Move on to the next one.</li></ul>',
  `<p>${LAST_LINE}</p>`,
].join('');

const POSTS = [
  'We stopped writing posts from scratch in March.\n\nEvery draft now starts from a line that already worked, and a person says yes or no.',
  'Three signs a caption was written for nobody:\n\n1. It opens with a question no one asked.\n2. It could belong to any brand.\n3. It ends with "thoughts?"',
  'New: read a whole article before you approve it, on your phone.',
];

function buildItem(id: string, overrides: Record<string, unknown>) {
  return {
    createdAt: '2026-12-26T09:00:00.000Z',
    format: 'post',
    id,
    platform: 'twitter',
    scheduledDate: '2026-12-29T09:00:00.000Z',
    status: TurboRunItemStatus.COMPLETED,
    ...overrides,
  };
}

async function mockApprovals(page: Page) {
  const actions: Record<string, unknown>[] = [];
  let items = [
    buildItem('article', {
      caption: ARTICLE,
      format: 'article',
      platform: 'website',
      postId: 'post-article',
    }),
    ...POSTS.map((caption, index) =>
      buildItem(`post-${index + 1}`, {
        caption,
        platform: index === 1 ? 'linkedin' : 'twitter',
      }),
    ),
  ];
  const readRun = () => ({
    attributes: {
      brandId: 'brand-1',
      createdAt: '2026-12-26T09:00:00.000Z',
      items,
      learningSignals: { approvalCount: 6, refusalCount: 3 },
      status: 'completed',
      totalCount: items.length,
    },
    id: 'run-1',
    type: 'turbo-run',
  });

  await page.route(/\/v1\/turbo-runs(\/|\?|$)/, async (route) => {
    const request = route.request();
    if (request.method() === 'POST') {
      const body = request.postDataJSON() as {
        action: string;
        itemIds: string[];
      };
      actions.push(body);
      const decision = { approve: 'approved', reject: 'rejected' }[body.action];
      items = items.map((item) =>
        body.itemIds.includes(item.id)
          ? { ...item, reviewDecision: decision }
          : item,
      );
    }
    const isList = /\/turbo-runs(\?|$)/.test(request.url());
    await route.fulfill({ json: { data: isList ? [readRun()] : readRun() } });
  });
  await page.route(/\/v1\/review-inbox(\?|$)/, (route) =>
    route.fulfill({ json: { data: [] } }),
  );
  await page.route(/\/v1\/review-inbox\/count/, (route) =>
    route.fulfill({
      json: {
        waitingCount: items.filter((item) => !('reviewDecision' in item))
          .length,
      },
    }),
  );
  await page.route(/\/v1\/posts\/post-article(\?|$)/, (route) =>
    route.fulfill({
      json: {
        data: {
          attributes: {
            description: ARTICLE,
            label: 'How to publish every day without sounding like everyone',
            platform: 'website',
            status: 'draft',
          },
          id: 'post-article',
          type: 'post',
        },
      },
    }),
  );
  return actions;
}

async function openApprovals(page: Page) {
  await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
  const actions = await mockApprovals(page);
  await page.goto(ROUTE, { waitUntil: 'domcontentloaded' });
  await expect(
    page.getByRole('heading', { name: 'Start from what already worked' }),
  ).toBeVisible();
  return actions;
}

test.describe('Publishing: Approvals', () => {
  test('reads an article in full, refuses it with a reason and moves on', async ({
    authenticatedPage: page,
  }, testInfo) => {
    const actions = await openApprovals(page);

    // The menu names the page, says how much waits, and stays in place.
    const row = page.getByTestId('app-sidebar-page-approvals');
    await expect(row).toBeVisible();
    await expect(row).toContainText('4');
    await expect(page.getByText('1 of 4', { exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('one-by-one.png') });

    // The decision stays in reach while the whole article scrolls.
    await page.getByText(LAST_LINE).scrollIntoViewIfNeeded();
    await expect(page.getByText(LAST_LINE)).toBeInViewport();
    const refuse = page.getByRole('button', { name: 'Refuse', exact: true });
    await expect(refuse).toBeInViewport();

    await refuse.click();
    await page.screenshot({ path: testInfo.outputPath('why.png') });
    await page.getByRole('button', { name: 'Not my voice' }).click();

    await expect(page.getByText('1 of 3', { exact: true })).toBeVisible();
    await expect(
      page.getByText('We stopped writing posts from scratch').first(),
    ).toBeVisible();
    await expect(row).toContainText('3');
    expect(actions).toEqual([
      {
        action: 'reject',
        itemIds: ['article'],
        rejectionReason: 'off_voice',
      },
    ]);
    await page.screenshot({ path: testInfo.outputPath('next-post.png') });
    await assertNoErrorBoundaryFallback(page, ROUTE);
  });

  test('shows every piece as a card and opens one from there', async ({
    authenticatedPage: page,
  }, testInfo) => {
    await openApprovals(page);
    await page.getByRole('radio', { name: 'All' }).click();

    await expect(page).toHaveURL(/view=all/);
    await expect(page.getByRole('main').getByRole('checkbox')).toHaveCount(4);
    await page.screenshot({ path: testInfo.outputPath('all.png') });

    await page
      .getByRole('button', { name: /^Three signs a caption/ })
      .first()
      .click();
    await expect(page).toHaveURL(/approvals\/run-1\/post-2/);
    await page.goBack();
    await expect(page.getByRole('main').getByRole('checkbox')).toHaveCount(4);
    await assertNoErrorBoundaryFallback(page, ROUTE);
  });

  test('says which earlier decisions shaped a piece', async ({
    authenticatedPage: page,
  }, testInfo) => {
    await openApprovals(page);
    await page.goto(`${ROUTE}/run-1/post-1`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Details' }).click();

    const receipt = page.getByText(
      'Written with 6 approved drafts and 3 refusals from earlier reviews.',
    );
    await receipt.scrollIntoViewIfNeeded();
    await expect(receipt).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath('learned.png') });
  });

  test.describe('on a phone', () => {
    test.use({ viewport: { height: 844, width: 390 } });

    test('keeps the decision in reach under the full article', async ({
      authenticatedPage: page,
    }, testInfo) => {
      await openApprovals(page);
      const approve = page.getByRole('button', {
        exact: true,
        name: 'Approve',
      });
      const refuse = page.getByRole('button', { exact: true, name: 'Refuse' });
      for (const button of [approve, refuse]) {
        await expect(button).toBeInViewport({ ratio: 1 });
        const box = await button.boundingBox();
        expect(box?.height).toBeGreaterThanOrEqual(44);
      }
      await page.screenshot({ path: testInfo.outputPath('phone.png') });

      await page.getByText(LAST_LINE).scrollIntoViewIfNeeded();
      await expect(page.getByText(LAST_LINE)).toBeInViewport();
      await expect(approve).toBeInViewport({ ratio: 1 });
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth,
        ),
      ).toBe(true);

      await refuse.click();
      await expect(
        page.getByRole('button', { name: 'Not my voice' }),
      ).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: testInfo.outputPath('phone-why.png') });
      await assertNoErrorBoundaryFallback(page, ROUTE);
    });
  });
});
