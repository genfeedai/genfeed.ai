import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { expect, test } from '../../fixtures/auth.fixture';
import { brandPath } from '../../utils/app-chrome';
import { assertRouteRenders } from '../../utils/route-assertions';

/**
 * A page on a phone: its header stays short, the open tab shows, an empty
 * table keeps whole headings, and nothing paints an empty bar.
 *
 * Auth and every API call are mocked by the fixtures.
 */
test.describe('Shell — phone layout', () => {
  test.setTimeout(90_000);
  test.use({ viewport: { height: 844, width: 390 } });

  test('shows Filters whole on a settings page', async ({
    authenticatedPage: page,
  }) => {
    await assertRouteRenders(page, brandPath(APP_ROUTES.SETTINGS.BRAND_USAGE));

    // The window is narrower than the phone, so its toolbar wraps and nothing
    // is cut off.
    const window = page.getByTestId('settings-modal-page');
    const filters = window.getByRole('button', { name: /^Filters/ });
    await expect(filters).toBeInViewport({ ratio: 1 });
    expect(await window.evaluate((node) => node.scrollWidth)).toBe(
      await window.evaluate((node) => node.clientWidth),
    );
  });

  test('shows the tabs whole beside the search on a page', async ({
    authenticatedPage: page,
  }) => {
    await assertRouteRenders(page, brandPath(APP_ROUTES.AUTOMATION.WORKFLOWS));

    const tabs = page.getByTestId('section-topbar-tabs');
    await expect(tabs.getByText('Templates')).toBeInViewport({ ratio: 1 });
    await expect(tabs).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.body.scrollWidth)).toBe(390);
  });

  test('opens a page with its tab in view', async ({ adminPage: page }) => {
    await assertRouteRenders(
      page,
      `${APP_ROUTES.ADMIN.CUSTOMERS.ORGANIZATIONS}/org-1/community`,
    );

    const tab = page
      .getByTestId('page-header')
      .locator('a[aria-current="page"]');
    await expect(tab).toHaveText('Community');
    await expect(tab).toBeInViewport({ ratio: 1 });
  });

  test('shows whole headings on an empty table', async ({
    authenticatedPage: page,
  }) => {
    await assertRouteRenders(page, brandPath('/newsletter/subscribers'));

    const preview = page.locator('[data-slot="empty-state-preview"]');
    await expect(preview.getByText('Email', { exact: true })).toBeInViewport();
    // A heading is either on the first line, whole, or on a line out of sight.
    const cutOff = await preview.evaluate((node) => {
      const header = node.querySelector('.border-b') as HTMLElement;
      const box = header.getBoundingClientRect();
      return [...header.children]
        .filter((cell) => cell.getBoundingClientRect().top < box.bottom - 1)
        .filter((cell) => {
          const label = cell.firstElementChild as HTMLElement;
          return (
            label.scrollWidth > label.clientWidth ||
            label.getBoundingClientRect().right > box.right
          );
        })
        .map((cell) => cell.textContent);
    });
    expect(cutOff).toEqual([]);
  });

  test('has no empty bar above Clipper before its first project', async ({
    authenticatedPage: page,
  }) => {
    await assertRouteRenders(page, brandPath('/clipper'));

    await expect(page.locator('[data-output-empty]')).toBeAttached();
    await expect(
      page.getByTestId('agent-output-agent-pane').locator('header'),
    ).toBeHidden();
  });
});
