import { PostStatus } from '@genfeedai/contracts';
import type { Page } from '@playwright/test';
import {
  generateMockPost,
  mockCalendarPosts,
  mockPostsList,
} from '../../fixtures/api-mocks.fixture';
import { expect, firstVisitTest as test } from '../../fixtures/auth.fixture';
import { brandPath } from '../../utils/app-chrome';

const FIVE_COLUMNS = ['Needs you', 'Draft', 'Review', 'Scheduled', 'Published'];
const POSTS_PATH = brandPath('/publishing/posts?view=board');
const CAMPAIGN_ID = 'campaign-board';
const CAMPAIGN_PATH = brandPath(
  `/publishing/campaigns/${CAMPAIGN_ID}/content?view=board`,
);

const drafts = [
  'Five small habits that make a weekly newsletter easier to finish on time',
  'Behind the scenes of our spring photo shoot',
  'What we learned from a hundred customer calls',
  'A short guide to planning a month of posts in one afternoon',
  'Three questions to ask before you write a headline',
].map((label, index) =>
  generateMockPost({
    description: label,
    id: `board-draft-${index}`,
    label,
    platform: null,
    status: PostStatus.DRAFT,
  }),
);

async function mockCampaign(page: Page) {
  await page.route(/\/v1\/campaigns(?:\/[^?]*)?(?:\?.*)?$/, async (route) => {
    await route.fulfill({
      json: {
        data: {
          attributes: {
            brandId: 'brand-1',
            name: 'Spring launch',
            organizationId: 'org-1',
            status: 'active',
          },
          id: CAMPAIGN_ID,
          type: 'campaign',
        },
      },
    });
  });
}

const columnBox = async (page: Page, name: string) => {
  const box = await page
    .getByRole('region', { exact: true, name })
    .boundingBox();
  if (!box) throw new Error(`Column ${name} has no visible bounds`);
  return box;
};

test.describe('Posts board', () => {
  test('puts the five columns side by side over the full width on a desktop', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1600 });
    await mockCalendarPosts(page, []);
    await mockPostsList(page, drafts);
    await page.goto(POSTS_PATH);
    await expect(
      page.getByRole('region', { exact: true, name: 'Draft' }),
    ).toContainText('No channel yet');

    const boxes = [];
    for (const name of FIVE_COLUMNS) boxes.push(await columnBox(page, name));
    for (const [index, box] of boxes.entries()) {
      expect(Math.abs(box.y - boxes[0].y)).toBeLessThan(2);
      expect(Math.abs(box.width - boxes[0].width)).toBeLessThan(2);
      if (index > 0) expect(box.x).toBeGreaterThan(boxes[index - 1].x);
    }
    const last = boxes[boxes.length - 1];
    const main = await page.getByRole('main').first().boundingBox();
    expect(last.x + last.width).toBeLessThanOrEqual(
      (main?.x ?? 0) + (main?.width ?? 0),
    );
    expect(last.x + last.width - boxes[0].x).toBeGreaterThan(
      (main?.width ?? 0) * 0.85,
    );
  });

  test('shows a card’s actions on hover and on keyboard focus', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1600 });
    await mockCalendarPosts(page, []);
    await mockPostsList(page, drafts.slice(0, 1));
    await page.goto(POSTS_PATH);
    const card = page.getByRole('article');
    const remove = card.getByRole('button', { name: 'Delete' });
    const actions = remove.locator(
      'xpath=ancestor::*[contains(@class,"ml-auto")]',
    );
    await page.mouse.move(0, 0);
    await expect(actions).toHaveCSS('opacity', '0');
    await card.hover();
    await expect(actions).toHaveCSS('opacity', '1');
    await page.mouse.move(0, 0);
    await expect(actions).toHaveCSS('opacity', '0');
    await remove.focus();
    await expect(actions).toHaveCSS('opacity', '1');
  });

  test('swipes sideways between columns on a phone, on a campaign too', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 844, width: 390 });
    await mockCampaign(page);
    await mockCalendarPosts(page, drafts);
    await mockPostsList(page, drafts);
    for (const path of [POSTS_PATH, CAMPAIGN_PATH]) {
      await page.goto(path);
      const published = page.getByRole('region', {
        exact: true,
        name: 'Published',
      });
      await expect(published).toBeAttached();
      await expect(published).not.toBeInViewport();
      const first = await columnBox(page, 'Needs you');
      expect(first.width).toBeGreaterThan(250);
      expect(first.width).toBeLessThan(390);
      await published.scrollIntoViewIfNeeded();
      await expect(published).toBeInViewport();
      // Only the board scrolls sideways, never the page.
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth,
        ),
      ).toBe(true);
    }
  });
});

test.describe('Posts board on a touch screen', () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    viewport: { height: 844, width: 390 },
  });

  test('always shows a card’s actions, without covering its text', async ({
    authenticatedPage: page,
  }) => {
    await mockCalendarPosts(page, []);
    await mockPostsList(page, drafts.slice(0, 1));
    await page.goto(POSTS_PATH);
    const card = page.getByRole('article');
    const remove = card.getByRole('button', { name: 'Delete' });
    const actions = remove.locator(
      'xpath=ancestor::*[contains(@class,"ml-auto")]',
    );
    await expect(actions).toHaveCSS('opacity', '1');
    const text = await card.getByText('No channel yet').boundingBox();
    const box = await actions.boundingBox();
    if (!text || !box) throw new Error('The card has no visible bounds');
    expect(box.x >= text.x + text.width || box.y >= text.y + text.height).toBe(
      true,
    );
  });
});
