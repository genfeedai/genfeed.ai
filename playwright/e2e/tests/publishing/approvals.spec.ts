import { TurboRunItemStatus } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { Page } from '@playwright/test';
import {
  mockActiveSubscription,
  mockSelectedBrand,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { generateMockBrand } from '../../utils/api-interceptor';
import { brandPath } from '../../utils/app-chrome';
import { assertNoErrorBoundaryFallback } from '../../utils/route-assertions';
import { openSidePanelDetails, sidePanelToggle } from '../../utils/side-panel';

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

const DAY_MS = 24 * 60 * 60 * 1000;
const daysFromNow = (days: number) =>
  new Date(Date.now() + days * DAY_MS).toISOString();

function buildItem(id: string, overrides: Record<string, unknown>) {
  return {
    createdAt: '2026-12-26T09:00:00.000Z',
    format: 'post',
    id,
    platform: 'twitter',
    scheduledDate: daysFromNow(2),
    status: TurboRunItemStatus.COMPLETED,
    ...overrides,
  };
}

async function mockApprovals(
  page: Page,
  pieces?: ReturnType<typeof buildItem>[],
) {
  const actions: Record<string, unknown>[] = [];
  let items = pieces ?? [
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
        // The first post waited too long for its answer.
        ...(index === 0 ? { scheduledDate: daysFromNow(-1) } : {}),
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
        scheduledDate?: string;
      };
      actions.push(body);
      const decision = { approve: 'approved', reject: 'rejected' }[body.action];
      items = items.map((item) =>
        body.itemIds.includes(item.id)
          ? {
              ...item,
              reviewDecision: decision,
              ...(body.scheduledDate
                ? { scheduledDate: body.scheduledDate }
                : {}),
            }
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
  // The tests move time on instead of waiting for it.
  await page.clock.install();
  await page.goto(ROUTE, { waitUntil: 'domcontentloaded' });
  await expect(
    page.getByRole('heading', { name: 'Start from what already worked' }),
  ).toBeVisible();
  return actions;
}

/** Two drafts with a post behind them: one for no network yet, one for Facebook. */
async function openDraftsForAccounts(page: Page) {
  await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
  await mockSelectedBrand(
    page,
    generateMockBrand({
      credentials: ['twitter', 'linkedin', 'instagram'].map((platform) => ({
        brandId: 'brand-1',
        externalHandle: 'northstar',
        externalId: `${platform}-user-1`,
        externalName: 'Northstar',
        id: `account-${platform}`,
        isConnected: true,
        isDeleted: false,
        label: 'Northstar',
        platform,
      })),
    }),
  );
  const drafts = [
    { caption: POSTS[0], id: 'draft', platform: undefined },
    { caption: POSTS[2], id: 'facebook', platform: 'facebook' },
  ];
  const actions = await mockApprovals(
    page,
    drafts.map(({ id, ...draft }) =>
      buildItem(id, { ...draft, postId: `post-of-${id}` }),
    ),
  );
  for (const { caption, id, platform } of drafts) {
    await page.route(new RegExp(`/v1/posts/post-of-${id}(\\?|$)`), (route) =>
      route.fulfill({
        json: {
          data: {
            attributes: {
              description: caption,
              platform,
              scheduledDate: daysFromNow(2),
              status: 'draft',
            },
            id: `post-of-${id}`,
            type: 'post',
          },
        },
      }),
    );
  }
  await page.goto(ROUTE, { waitUntil: 'domcontentloaded' });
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
    // Sent only once it can no longer be undone.
    expect(actions).toEqual([]);
    await expect(row).toContainText('3', { timeout: 15_000 });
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

  test('asks a late piece for a new date, and an undone approval is never sent', async ({
    authenticatedPage: page,
  }, testInfo) => {
    const actions = await openApprovals(page);
    const late = page.getByText('Late', { exact: true });
    await page.keyboard.press('j');
    await expect(page.getByText('2 of 4', { exact: true })).toBeVisible();
    await expect(late).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('late.png') });

    // Approving asks when it goes out instead, with a date filled in.
    await page.keyboard.press('a');
    await expect(
      page.getByText(/Its time has passed. When should it go out/),
    ).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('new-date.png') });
    // A press this soon would count as the same one.
    await page.clock.runFor(700);
    await page.keyboard.press('a');

    const undo = page.getByTestId('review-undo-bar');
    await expect(undo).toContainText('Approved for');
    await expect(page.getByText('2 of 3', { exact: true })).toBeVisible();
    await expect(page).toHaveURL(/post-2$/);
    await page.screenshot({ path: testInfo.outputPath('undo.png') });
    await page.keyboard.press('u');

    await expect(late).toBeVisible();
    await expect(page.getByText('2 of 4', { exact: true })).toBeVisible();
    await expect(undo).toBeHidden();
    // Longer than a decision is held.
    await page.clock.runFor(7_000);
    expect(actions).toEqual([]);

    await page.keyboard.press('r');
    await page.screenshot({ path: testInfo.outputPath('why-keys.png') });
    await page.keyboard.press('Escape');
    await page.keyboard.press('a');
    await page.clock.runFor(700);
    await page.keyboard.press('a');
    await expect.poll(() => actions.length, { timeout: 15_000 }).toBe(1);
    expect(Date.parse(String(actions[0]?.scheduledDate))).toBeGreaterThan(
      Date.now(),
    );
    expect(actions[0]).toMatchObject({
      action: 'approve',
      itemIds: ['post-1'],
    });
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

  test('keeps the queue unpicked when a link names a request that is gone', async ({
    authenticatedPage: page,
  }, testInfo) => {
    await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
    await mockApprovals(page);
    await page.goto(`${ROUTE}?approval=mcp_approval%3Aelsewhere`, {
      waitUntil: 'domcontentloaded',
    });

    await expect(
      page.getByText(/already resolved, or it is not visible to you/),
    ).toBeVisible();
    await expect(page.getByRole('main').getByRole('checkbox')).toHaveCount(4);
    // Nothing to approve or refuse until the reviewer picks a piece.
    await expect(
      page.getByRole('button', { exact: true, name: 'Refuse' }),
    ).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('missing.png') });
    await assertNoErrorBoundaryFallback(page, ROUTE);
  });

  test('says which earlier decisions shaped a piece', async ({
    authenticatedPage: page,
  }, testInfo) => {
    await openApprovals(page);
    await page.goto(`${ROUTE}/run-1/post-1`, { waitUntil: 'domcontentloaded' });
    await openSidePanelDetails(page);
    const receipt = page.getByText(
      'Written with 6 approved drafts and 3 refusals from earlier reviews.',
    );
    await receipt.scrollIntoViewIfNeeded();
    await expect(receipt).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath('learned.png') });
  });

  test('schedules a draft for each account it was given', async ({
    authenticatedPage: page,
  }, testInfo) => {
    const actions = await openDraftsForAccounts(page);

    // Readable before anyone says where it goes, but not approvable.
    await expect(
      page.getByText('We stopped writing posts from scratch').first(),
    ).toBeVisible();
    const choose = page.getByRole('button', { name: 'Choose an account' });
    await expect(choose).toBeDisabled();
    await page.screenshot({ path: testInfo.outputPath('no-account.png') });

    const accounts = page.getByRole('group', { name: 'Accounts' });
    await accounts.getByRole('button', { name: /X$/ }).click();
    await accounts.getByRole('button', { name: /LinkedIn$/ }).click();
    await expect(page.getByText('Goes to X, LinkedIn')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('two-accounts.png') });

    await page.getByRole('button', { name: /^Approve for / }).click();
    // A network the brand has no account on asks for one.
    await expect(
      page.getByRole('link', { name: 'Connect Facebook' }),
    ).toBeVisible();
    await expect(choose).toBeDisabled();
    await page.screenshot({ path: testInfo.outputPath('connect.png') });

    await expect.poll(() => actions.length, { timeout: 15_000 }).toBe(1);
    expect(actions[0]).toMatchObject({
      action: 'approve',
      credentialIds: ['account-twitter', 'account-linkedin'],
      itemIds: ['draft'],
    });
    await assertNoErrorBoundaryFallback(page, ROUTE);
  });

  test('shows a whole picture with its text, date and decision beside it', async ({
    authenticatedPage: page,
  }, testInfo) => {
    await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
    await mockSelectedBrand(
      page,
      generateMockBrand({
        credentials: [
          {
            brandId: 'brand-1',
            externalHandle: 'northstar',
            externalId: 'twitter-user-1',
            externalName: 'Northstar',
            id: 'account-twitter',
            isConnected: true,
            isDeleted: false,
            label: 'Northstar',
            platform: 'twitter',
          },
        ],
      }),
    );
    await page.route(/portrait\.png/, (route) =>
      route.fulfill({
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="1122" height="1402"><rect width="100%" height="100%" fill="#8a6f4d"/></svg>',
        contentType: 'image/svg+xml',
      }),
    );
    await mockApprovals(page, [
      buildItem('picture', {
        caption: POSTS[2],
        mediaUrl: 'https://cdn.genfeed.ai/ingredients/images/portrait.png',
        postId: 'post-of-picture',
      }),
    ]);
    await page.route(/\/v1\/posts\/post-of-picture(\?|$)/, (route) =>
      route.fulfill({
        json: {
          data: {
            attributes: {
              description: POSTS[2],
              ingredients: [
                {
                  category: 'image',
                  cdnUrl:
                    'https://cdn.genfeed.ai/ingredients/images/portrait.png',
                  id: 'portrait',
                },
              ],
              platform: 'twitter',
              scheduledDate: daysFromNow(2),
              status: 'draft',
            },
            id: 'post-of-picture',
            type: 'post',
          },
        },
      }),
    );
    await page.goto(ROUTE, { waitUntil: 'domcontentloaded' });

    const picture = page.getByTestId(/^platform-preview-media-/);
    const text = page.getByText(POSTS[2], { exact: true }).first();
    const approve = page.getByRole('button', { name: /^Approve for / });
    for (const viewport of [
      { height: 900, width: 1440 },
      { height: 946, width: 2458 },
    ]) {
      await page.setViewportSize(viewport);
      for (const part of [picture, text, page.getByText('Goes out'), approve]) {
        await expect(part).toBeInViewport({ ratio: 1 });
      }
      const pictureBox = await picture.boundingBox();
      const textBox = await text.boundingBox();
      if (!pictureBox || !textBox) throw new Error('expected both halves');
      expect(pictureBox.width / pictureBox.height).toBeCloseTo(1122 / 1402, 1);
      expect(textBox.x).toBeGreaterThan(pictureBox.x + pictureBox.width);
      await page.screenshot({
        path: testInfo.outputPath(`picture-${viewport.width}.png`),
      });
    }

    // The open side panel leaves less room, never a decision out of sight.
    await page.setViewportSize({ height: 900, width: 1440 });
    await sidePanelToggle(page).click();
    await expect(page.getByText('Review history')).toBeVisible();
    for (const part of [picture, text, approve]) {
      await expect(part).toBeInViewport({ ratio: 1 });
    }
    await assertNoErrorBoundaryFallback(page, ROUTE);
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

      await page.getByRole('button', { name: 'Cancel' }).click();
      await page.getByRole('button', { exact: true, name: 'Next' }).click();
      await expect(page.getByText('Late', { exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Choose a time' }).click();
      await expect(page.getByText(/Its time has passed/)).toBeVisible();
      const approveNewDate = page.getByRole('button', {
        name: /^Approve for /,
      });
      await expect(approveNewDate).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: testInfo.outputPath('phone-date.png') });
      await page.clock.runFor(700);
      await approveNewDate.click();
      const undo = page.getByRole('button', { exact: true, name: 'Undo' });
      await expect(undo).toBeInViewport({ ratio: 1 });
      await expect(page.getByTestId('review-undo-bar')).toContainText(
        'Approved for',
      );
      await page.screenshot({ path: testInfo.outputPath('phone-undo.png') });
      await assertNoErrorBoundaryFallback(page, ROUTE);
    });
  });
});
