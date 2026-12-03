import { expect, type Locator, type Page } from '@playwright/test';
import { holdRequests } from './block-skeleton-helpers';

/** Exercise the same list before and after its first response, including the
 * loading indicator so an unmounted page cannot pass the absence checks. */
export async function expectHeldList(
  page: Page,
  options: {
    path: string;
    endpoint: string;
    response: unknown;
    loading: Locator;
    empty: Locator;
    action?: Locator;
  },
) {
  const matches = (url: URL) =>
    url.pathname.replace(/\/$/, '').endsWith(options.endpoint);
  await page.route(matches, (route) =>
    route.fulfill({ json: options.response }),
  );
  const held = await holdRequests(page, matches);
  try {
    await page.goto(options.path, { waitUntil: 'domcontentloaded' });
    await held.whenHeld;
    await expect(options.loading).toBeVisible();
    await expect(options.empty).toHaveCount(0);
    if (options.action) await expect(options.action).toHaveCount(0);
  } finally {
    held.release();
  }
  await expect(options.empty).toBeVisible();
}
