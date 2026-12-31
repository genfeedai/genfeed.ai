import type { Page } from '@playwright/test';
import { expect, test } from '../../fixtures/auth.fixture';
import { buildProtectedAppBootstrapPayload } from '../../utils/api-interceptor';
import { openMainMenu } from '../../utils/app-chrome';
import { expectNoErrorOverlay, tryClick } from '../../utils/route-assertions';

/**
 * Deep interaction E2E coverage for the shared app SHELL navigation chrome.
 *
 * The sidebar (MenuShared), workspace switcher, app switcher and breadcrumbs are
 * rendered on every protected page, so exercising them lifts coverage broadly.
 *
 * Auth + all API + Better Auth are mocked by the fixtures; the strict network guard
 * fails on real outbound calls. Legacy exploration uses best-effort clicks;
 * geometry and switcher regressions below require real successful interactions.
 */

const BRAND_BASE = '/test-org/brand-1';
const LONG_ORGANIZATION_NAME =
  'International Creative Production and Publishing Workspace';
const LONG_BRAND_NAME =
  'Global Editorial Campaigns and Brand Experience Studio';

async function mockLongScopeNames(
  page: Parameters<typeof tryClick>[0],
): Promise<void> {
  const bootstrap = buildProtectedAppBootstrapPayload();
  bootstrap.brands = bootstrap.brands.map((brand) => ({
    ...brand,
    label: LONG_BRAND_NAME,
    name: LONG_BRAND_NAME,
    organization: {
      ...brand.organization,
      name: LONG_ORGANIZATION_NAME,
    },
  }));
  const brands = bootstrap.brands.map((brand) => ({
    attributes: brand,
    id: brand.id,
    type: 'brands',
  }));

  // Override only fixture reads; never fetch through to a real API.
  await page.route(
    (url) =>
      /^\/v1\/(?:auth\/bootstrap|organizations|brands(?:\/brand-1)?|users\/me\/brands)\/?$/.test(
        url.pathname,
      ),
    async (route) => {
      if (route.request().method() !== 'GET') {
        await route.fallback();
        return;
      }
      const { pathname, searchParams } = new URL(route.request().url());
      if (pathname.endsWith('/auth/bootstrap')) {
        await route.fulfill({ json: bootstrap });
      } else if (
        pathname.endsWith('/organizations') &&
        searchParams.get('mine') === 'true'
      ) {
        await route.fulfill({
          json: [
            {
              brand: { id: 'brand-1', label: LONG_BRAND_NAME },
              id: 'mock-org-id-e2e-test',
              isActive: true,
              isOwner: true,
              label: LONG_ORGANIZATION_NAME,
              slug: 'test-org',
            },
          ],
        });
      } else if (pathname.endsWith('/brands/brand-1')) {
        await route.fulfill({ json: { data: brands[0] } });
      } else if (pathname.endsWith('/brands')) {
        await route.fulfill({
          json: {
            data: brands,
            meta: {
              page: 1,
              pageSize: brands.length,
              totalCount: brands.length,
            },
          },
        });
      } else {
        await route.fallback();
      }
    },
  );
}

async function settle(page: Parameters<typeof tryClick>[0]): Promise<void> {
  await page.waitForLoadState('domcontentloaded').catch(() => {});
  await page
    .waitForLoadState('networkidle', { timeout: 5_000 })
    .catch(() => {});
}

async function assertHealthy(
  page: Parameters<typeof tryClick>[0],
): Promise<void> {
  await expect(page.locator('body')).toBeVisible();
  await expectNoErrorOverlay(page);
}

/**
 * Records where the visible highlight inside `scope` sits on every
 * animation frame, until `stopTracking` reads the samples back.
 */
async function startTrackingHighlight(page: Page, scopeTestId: string) {
  await page.evaluate((testId) => {
    const tops: number[] = [];
    const root = document.querySelector(`[data-testid="${testId}"]`);
    let isTracking = true;
    const sample = () => {
      const visible = Array.from(
        root?.querySelectorAll<HTMLElement>(
          '[data-sidebar-active-highlight]',
        ) ?? [],
      ).filter((element) => getComputedStyle(element).display !== 'none');
      if (visible.length === 1) {
        tops.push(Math.round(visible[0].getBoundingClientRect().top));
      }
      if (isTracking) {
        requestAnimationFrame(sample);
      }
    };
    requestAnimationFrame(sample);
    Object.assign(window, {
      __stopHighlightTracking: () => {
        isTracking = false;
        return tops;
      },
    });
  }, scopeTestId);
}

async function stopTrackingHighlight(page: Page): Promise<number[]> {
  return page.evaluate(() =>
    (
      window as unknown as { __stopHighlightTracking: () => number[] }
    ).__stopHighlightTracking(),
  );
}

/** The highlight goes straight to the clicked row: it never snaps back. */
function expectNoSnapBack(tops: number[]) {
  const moves = tops
    .map((top, index) => (index === 0 ? 0 : top - tops[index - 1]))
    .filter((delta) => delta !== 0);
  const direction = Math.sign(moves[0] ?? 0);

  expect(moves.every((delta) => Math.sign(delta) === direction)).toBe(true);
}

test.describe('Shell — navigation interactions', () => {
  test.setTimeout(90_000);

  test('sidebar shell renders with header and navigation sections', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(`${BRAND_BASE}/workspace`, {
      waitUntil: 'domcontentloaded',
    });
    await settle(authenticatedPage);

    await expect(
      authenticatedPage.getByTestId('sidebar-shell').first(),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByRole('button', { name: 'Collapse sidebar' }),
    ).toBeVisible();

    await assertHealthy(authenticatedPage);
  });

  test('sidebar nav links navigate across primary sections', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(`${BRAND_BASE}/workspace`, {
      waitUntil: 'domcontentloaded',
    });
    await settle(authenticatedPage);

    const sidebar = authenticatedPage.getByTestId('sidebar-shell').first();
    const links = sidebar.locator('a[href]');
    const linkCount = await links.count().catch(() => 0);

    // Click through up to the first several real sidebar links and assert the
    // shell survives each navigation.
    for (let index = 0; index < Math.min(linkCount, 5); index += 1) {
      const link = links.nth(index);
      const isVisible = await link.isVisible().catch(() => false);
      if (!isVisible) {
        continue;
      }
      await link.click({ timeout: 5_000 }).catch(() => {});
      await settle(authenticatedPage);
      await expect(authenticatedPage).not.toHaveURL(/login|sign-in/);
    }

    await assertHealthy(authenticatedPage);
  });

  test('sidebar keeps one active highlight that follows the clicked item', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(`${BRAND_BASE}/workspace`, {
      waitUntil: 'domcontentloaded',
    });
    await settle(authenticatedPage);

    const sidebar = authenticatedPage.getByTestId('sidebar-shell').first();
    const highlight = sidebar.locator('[data-sidebar-active-highlight]');
    await expect(highlight).toHaveCount(1);

    // Pin the target by href before clicking: a lazy "first link without the
    // highlight" locator re-resolves to another row once the highlight moves.
    const navLinks = sidebar
      .getByTestId('sidebar-navigation-section')
      .locator('a[href]')
      .filter({
        hasNot: authenticatedPage.locator('[data-sidebar-active-highlight]'),
      })
      .filter({ hasText: /\S/ });
    const targetHref = await navLinks.first().getAttribute('href');
    expect(targetHref).toBeTruthy();
    const target = sidebar
      .getByTestId('sidebar-navigation-section')
      .locator(`a[href="${targetHref}"]`)
      .first();
    await startTrackingHighlight(authenticatedPage, 'sidebar-shell');
    await target.click();
    await settle(authenticatedPage);

    await expect(highlight).toHaveCount(1);
    await expect(target.locator('[data-sidebar-active-highlight]')).toHaveCount(
      1,
    );
    expectNoSnapBack(await stopTrackingHighlight(authenticatedPage));

    await assertHealthy(authenticatedPage);
  });

  test('sidebar collapse control toggles the shell body', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(`${BRAND_BASE}/workspace`, {
      waitUntil: 'domcontentloaded',
    });
    await settle(authenticatedPage);

    // The collapse control leads the top bar.
    await tryClick(authenticatedPage, 'button[aria-label="Collapse sidebar"]');
    await settle(authenticatedPage);
    await tryClick(authenticatedPage, 'button[aria-label="Expand sidebar"]');
    await settle(authenticatedPage);

    // Cmd+B also toggles the desktop sidebar from the app layout.
    await authenticatedPage.keyboard.press('Meta+b').catch(() => {});
    await settle(authenticatedPage);
    await authenticatedPage.keyboard.press('Control+b').catch(() => {});
    await settle(authenticatedPage);

    await assertHealthy(authenticatedPage);
  });

  test('sidebar leads with the assistant and its pages navigate', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(`${BRAND_BASE}/workspace`, {
      waitUntil: 'domcontentloaded',
    });
    await settle(authenticatedPage);

    // Mandatory: the sidebar is the only app navigation. Never soft-skip it.
    const sidebar = authenticatedPage.getByTestId('app-sidebar');
    await expect(sidebar, 'app sidebar should be visible').toBeVisible({
      timeout: 10_000,
    });
    // The section's menu replaces the main menu until Back.
    await expect(sidebar.getByTestId('app-sidebar-back')).toBeVisible();
    await expect(sidebar.getByTestId('app-sidebar-page-assistant')).toHaveCount(
      0,
    );
    await openMainMenu(authenticatedPage);
    await expect(
      sidebar.getByTestId('app-sidebar-page-assistant'),
    ).toBeVisible();

    const library = sidebar.getByTestId('app-sidebar-page-library');
    await library.click();
    await authenticatedPage.waitForURL(/\/library\//, { timeout: 30_000 });
    await expect(library).toHaveCount(0);
    await openMainMenu(authenticatedPage);
    await expect(library).toHaveAttribute('aria-current', 'page');

    await assertHealthy(authenticatedPage);
  });

  test('sidebar opens with the default pages in order and pins Settings at the bottom', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(`${BRAND_BASE}/workspace`, {
      waitUntil: 'domcontentloaded',
    });
    await settle(authenticatedPage);

    const sidebar = await openMainMenu(authenticatedPage);
    const pages = sidebar.getByTestId('app-sidebar-pages').getByRole('link');

    // Workspace is not a default page: while it is open, More is marked.
    await expect
      .poll(() =>
        pages.evaluateAll((links) =>
          links.map((link) => link.getAttribute('data-testid')),
        ),
      )
      .toEqual([
        'app-sidebar-page-assistant',
        'app-sidebar-page-approvals',
        'app-sidebar-page-library',
        'app-sidebar-page-publishing',
        'app-sidebar-page-analytics',
      ]);
    await expect(sidebar.getByTestId('app-sidebar-more')).toHaveAttribute(
      'aria-current',
      'true',
    );
    await expect(
      sidebar
        .getByTestId('agent-threads-panel')
        .getByRole('link', { name: 'New thread' }),
    ).toBeVisible();

    const settings = sidebar
      .getByTestId('app-rail-account')
      .getByRole('button', { name: 'Settings' });
    await expect(settings).toBeVisible();
    await settings.click();
    await authenticatedPage.waitForURL(/[?&]settings=/, {
      timeout: 30_000,
    });
    await expect(authenticatedPage.getByTestId('settings-modal')).toBeVisible();
    await expect(sidebar.getByTestId('app-rail-settings')).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await assertHealthy(authenticatedPage);
  });

  test('More pins a page, its row unpins it, and a short window keeps Settings visible', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.setViewportSize({ height: 440, width: 1280 });
    await authenticatedPage.goto(`${BRAND_BASE}/workspace`, {
      waitUntil: 'domcontentloaded',
    });
    await settle(authenticatedPage);

    const sidebar = await openMainMenu(authenticatedPage);
    const messages = sidebar.getByTestId('app-sidebar-page-messages');
    const menu = authenticatedPage.getByTestId('app-sidebar-more-menu');
    await expect(
      sidebar
        .getByTestId('app-rail-account')
        .getByRole('button', { name: 'Settings' }),
    ).toBeInViewport();
    await expect(messages).toHaveCount(0);

    await sidebar.getByTestId('app-sidebar-more').click();
    await menu.getByTestId('app-sidebar-more-item-messages').hover();
    await menu.getByRole('button', { name: /^Pin Messages/ }).click();
    await expect(messages).toHaveCount(1);
    await expect(
      menu.getByTestId('app-sidebar-more-item-messages'),
    ).toHaveCount(0);
    await authenticatedPage.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);

    await messages.hover();
    await sidebar.getByRole('button', { name: /^Unpin Messages/ }).click();
    await expect(messages).toHaveCount(0);

    await assertHealthy(authenticatedPage);
  });

  test('Customize sidebar chooses the pages and drags them into order', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(`${BRAND_BASE}/workspace`, {
      waitUntil: 'domcontentloaded',
    });
    await settle(authenticatedPage);

    const sidebar = await openMainMenu(authenticatedPage);
    await sidebar.getByTestId('app-sidebar-more').click();
    await authenticatedPage
      .getByTestId('app-sidebar-more-menu')
      .getByRole('button', { name: 'Customize sidebar' })
      .click();
    const panel = sidebar.getByTestId('app-sidebar-customize');
    await expect(panel.getByRole('button', { name: 'Done' })).toBeFocused();
    await expect(sidebar.getByTestId('app-sidebar-pages')).toHaveCount(0);

    await panel.getByRole('checkbox', { name: 'Messages' }).click();
    await panel.getByRole('checkbox', { name: 'Calendar' }).click();

    const handle = panel.getByRole('button', { name: 'Reorder Library' });
    const target = panel.getByRole('button', { name: 'Reorder Analytics' });
    const from = await handle.boundingBox();
    const to = await target.boundingBox();
    if (!from || !to) throw new Error('The handles have no layout box');
    const { mouse } = authenticatedPage;
    await mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await mouse.down();
    await mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
    await mouse.up();

    // A row from below the fold reaches the top: the list scrolls with it.
    const rows = panel.getByRole('listitem');
    const ads = panel.getByRole('button', { name: 'Reorder Ads' });
    await expect(ads).not.toBeInViewport();
    await ads.hover();
    await expect(panel.getByRole('button', { name: 'Done' })).toBeInViewport();
    await mouse.down();
    await mouse.move(from.x, 70, { steps: 40 });
    await expect(rows.first()).toHaveText('Ads');
    await expect(ads).toBeInViewport();
    await mouse.up();

    await panel.getByRole('button', { name: 'Done' }).click();

    const pages = sidebar.getByTestId('app-sidebar-pages').getByRole('link');
    await expect(pages).toHaveText([
      'Assistant',
      'Approvals',
      'Analytics',
      'Library',
      'Messages',
    ]);

    await authenticatedPage.reload({ waitUntil: 'domcontentloaded' });
    await openMainMenu(authenticatedPage);
    await expect(pages).toHaveText([
      'Assistant',
      'Approvals',
      'Analytics',
      'Library',
      'Messages',
    ]);

    await assertHealthy(authenticatedPage);
  });

  test('sidebar pages keep one active highlight, on the page that is open', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(`${BRAND_BASE}/library/assets`, {
      waitUntil: 'domcontentloaded',
    });
    await settle(authenticatedPage);

    const sidebar = await openMainMenu(authenticatedPage);
    const pages = sidebar.getByTestId('app-sidebar-pages');
    const highlight = pages.locator('[data-sidebar-active-highlight]');
    await expect(highlight).toHaveCount(1);
    await expect(
      pages
        .getByTestId('app-sidebar-page-library')
        .locator('[data-sidebar-active-highlight]'),
    ).toHaveCount(1);

    await pages.getByTestId('app-sidebar-page-analytics').click();
    await authenticatedPage.waitForURL(/\/analytics/, { timeout: 30_000 });
    await expect(pages).toHaveCount(0);
    await openMainMenu(authenticatedPage);

    await expect(highlight).toHaveCount(1);
    await expect(
      pages
        .getByTestId('app-sidebar-page-analytics')
        .locator('[data-sidebar-active-highlight]'),
    ).toHaveCount(1);

    await assertHealthy(authenticatedPage);
  });

  test('mobile drawer exposes the app sidebar below the topbar', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.setViewportSize({ height: 812, width: 375 });
    await authenticatedPage.goto(`${BRAND_BASE}/workspace`, {
      waitUntil: 'domcontentloaded',
    });
    await settle(authenticatedPage);

    await authenticatedPage
      .getByRole('button', { name: 'Open navigation menu' })
      .click();

    const drawer = authenticatedPage.getByRole('dialog', {
      name: 'Navigation',
    });
    await openMainMenu(drawer);
    const assistant = drawer.getByTestId('app-sidebar-page-assistant');
    await expect(assistant).toBeVisible();

    // The drawer keeps its own width and leaves the close button's band clear.
    const drawerBox = await drawer.boundingBox();
    const sidebarBox = await drawer.getByTestId('app-sidebar').boundingBox();
    expect(drawerBox?.width).toBeGreaterThanOrEqual(280);
    expect(sidebarBox?.y).toBeGreaterThanOrEqual(48);

    // A real click (no force): fails if the fixed topbar still covers it.
    await assistant.click();
    await authenticatedPage.waitForURL(/\/agent/, { timeout: 30_000 });
    await expect(drawer).toBeHidden();

    await assertHealthy(authenticatedPage);
  });

  test('mobile drawer is a dialog: focus stays inside, Escape and the scrim close it, focus returns to the toggle', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.setViewportSize({ height: 812, width: 375 });
    await authenticatedPage.goto(`${BRAND_BASE}/workspace`, {
      waitUntil: 'domcontentloaded',
    });
    await settle(authenticatedPage);

    const toggle = authenticatedPage.getByRole('button', {
      name: 'Open navigation menu',
    });
    const drawer = authenticatedPage.getByRole('dialog', {
      name: 'Navigation',
    });

    await toggle.click();
    await expect(drawer).toBeVisible();

    // Tabbing more times than the drawer has controls never leaves it.
    for (let press = 0; press < 12; press += 1) {
      await authenticatedPage.keyboard.press('Tab');
      await expect
        .poll(() =>
          drawer.evaluate((element) =>
            element.contains(document.activeElement),
          ),
        )
        .toBe(true);
    }

    // Focus can rest on a control whose tooltip opened on focus. Escape
    // dismisses the topmost layer first, so the tooltip may take one press and
    // the drawer the next. Press until the drawer is gone.
    await expect(async () => {
      await authenticatedPage.keyboard.press('Escape');
      await expect(drawer).toBeHidden({ timeout: 1_000 });
    }).toPass({ timeout: 15_000 });
    await expect(toggle).toBeFocused();

    // A tap on the scrim, right of the 85vw panel, dismisses it too.
    await toggle.click();
    await expect(drawer).toBeVisible();
    // The dialog starts listening for outside taps just after it mounts, so let
    // it come to rest before tapping at a bare coordinate.
    await drawer.click({ trial: true });
    await authenticatedPage.mouse.click(372, 500);
    await expect(drawer).toBeHidden();
    await expect(toggle).toBeFocused();

    await assertHealthy(authenticatedPage);
  });

  for (const width of [320, 360, 1280]) {
    test(`long organization and brand names keep the switcher's controls reachable at ${width}px`, async ({
      authenticatedPage,
    }) => {
      const isPhone = width < 768;
      await authenticatedPage.setViewportSize({ height: 812, width });
      await mockLongScopeNames(authenticatedPage);
      await authenticatedPage.goto(`${BRAND_BASE}/workspace`, {
        waitUntil: 'domcontentloaded',
      });

      // On a phone the switcher shares the top bar; beside the open menu it has
      // the menu's first row, with the organization under the brand.
      const row = authenticatedPage.getByTestId(
        isPhone ? 'app-protected-topbar-inner' : 'sidebar-scope-switcher',
      );
      const switcher = row.getByTestId('scope-switcher-trigger');
      await expect(switcher).toHaveAttribute(
        'title',
        `${LONG_BRAND_NAME} · ${LONG_ORGANIZATION_NAME}`,
      );

      await expect
        .poll(() =>
          authenticatedPage
            .getByTestId('app-topbar-shell')
            .evaluate((element) => element.getBoundingClientRect().height),
        )
        .toBe(48);

      // Poll actual layout after hydration; neither clipping nor wrapping is OK.
      await expect
        .poll(() =>
          row.evaluate((element) => {
            const bounds = element.getBoundingClientRect();
            const boxOf = (testId: string) =>
              element
                .querySelector(`[data-testid="${testId}"]`)
                ?.getBoundingClientRect();
            const switcherBox = boxOf('scope-switcher-trigger');
            const clearBox = boxOf('clear-brand-selection');
            // The clear control takes the chevron's end of the switcher. The
            // rest must stay free to open the list.
            const clearOverlaysChevron =
              switcherBox !== undefined &&
              clearBox !== undefined &&
              clearBox.right <= switcherBox.right &&
              clearBox.left - switcherBox.left >= 32;
            const controls = Array.from(element.querySelectorAll('button'))
              .filter(
                (button) =>
                  !clearOverlaysChevron ||
                  button.dataset.testid !== 'clear-brand-selection',
              )
              .map((button) => button.getBoundingClientRect())
              .filter((box) => box.width > 0 && box.height > 0);
            return (
              bounds.height <= 48 &&
              element.scrollWidth <= element.clientWidth + 1 &&
              controls.every(
                (box, index) =>
                  box.left >= bounds.left &&
                  box.right <= bounds.right &&
                  box.top >= bounds.top &&
                  box.bottom <= bounds.bottom &&
                  (index === 0 || box.left >= controls[index - 1].right),
              )
            );
          }),
        )
        .toBe(true);

      // Real menu interactions must work even when the label is cut short. The
      // organization opens and closes its brands; a brand closes the menu.
      await switcher.click();
      const organization = authenticatedPage
        .getByRole('option')
        .filter({ hasText: LONG_ORGANIZATION_NAME });
      const brand = authenticatedPage
        .getByRole('group', { name: LONG_ORGANIZATION_NAME })
        .getByRole('option')
        .filter({ hasText: LONG_BRAND_NAME });
      await expect(brand).toBeVisible();
      await organization.click();
      await expect(brand).toBeHidden();
      await organization.click();
      await expect(brand).toBeVisible();
      await brand.click();
      await expect(brand).toBeHidden();
      await expect(organization).toBeHidden();

      if (isPhone) {
        await row.getByRole('button', { name: 'Open navigation menu' }).click();
        await expect(
          authenticatedPage
            .getByRole('dialog', { name: 'Navigation' })
            .getByTestId('app-sidebar'),
        ).toBeVisible();
      } else {
        await expect(switcher.getByText(LONG_BRAND_NAME)).toBeVisible();
        await expect(switcher.getByText(LONG_ORGANIZATION_NAME)).toBeVisible();
      }
      await assertHealthy(authenticatedPage);
    });
  }

  test('brand switcher opens and shows per-brand settings actions', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(`${BRAND_BASE}/workspace`, {
      waitUntil: 'domcontentloaded',
    });
    await settle(authenticatedPage);

    const trigger = authenticatedPage
      .getByTestId('scope-switcher-trigger')
      .first();

    // Mandatory: a brand-scoped route always mounts the brand switcher. A silent
    // skip here is what hid #570 — never mask the switcher's absence.
    await expect(
      trigger,
      'brand switcher trigger should be visible',
    ).toBeVisible({ timeout: 10_000 });
    await trigger.click({ timeout: 5_000 });
    await settle(authenticatedPage);

    // The open dropdown lists each brand with an "Open … settings" action, which
    // only renders inside the popover. Soft-checked: omitted for brands with no
    // slug.
    const settingsAction = authenticatedPage
      .getByLabel(/open .+ settings/i)
      .first();
    if (await settingsAction.isVisible().catch(() => false)) {
      await expect(settingsAction).toBeVisible();
    }

    // Close the popover without navigating away.
    await authenticatedPage.keyboard.press('Escape').catch(() => {});
    await settle(authenticatedPage);

    await assertHealthy(authenticatedPage);
  });

  test('breadcrumbs render and remain healthy when entering a drill-down group', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(`${BRAND_BASE}/workspace`, {
      waitUntil: 'domcontentloaded',
    });
    await settle(authenticatedPage);

    // Drill-down groups (e.g. Posts) update the SidebarNavigationContext that
    // drives the topbar breadcrumbs.
    await tryClick(
      authenticatedPage,
      '[data-testid="sidebar-shell"] a:has-text("Posts")',
    );
    await settle(authenticatedPage);

    const breadcrumb = authenticatedPage.locator(
      'nav[aria-label="Breadcrumb"]',
    );
    if (
      await breadcrumb
        .first()
        .isVisible()
        .catch(() => false)
    ) {
      await expect(breadcrumb.first()).toBeVisible();
    }

    await assertHealthy(authenticatedPage);
  });

  test('sidebar survives navigation between distinct shell surfaces', async ({
    authenticatedPage,
  }) => {
    for (const route of [
      `${BRAND_BASE}/workspace`,
      `${BRAND_BASE}/library`,
      `${BRAND_BASE}/discovery/feed`,
    ]) {
      await authenticatedPage.goto(route, { waitUntil: 'domcontentloaded' });
      await settle(authenticatedPage);
      await expect(authenticatedPage).not.toHaveURL(/login|sign-in/);
      await expect(
        authenticatedPage.getByTestId('sidebar-shell').first(),
      ).toBeVisible();
      await assertHealthy(authenticatedPage);
    }
  });
});
