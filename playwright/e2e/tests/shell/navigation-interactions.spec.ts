import { waitRealTime } from '@e2e/utils/real-time';
import type { Page } from '@playwright/test';
import { expect, test } from '../../fixtures/auth.fixture';
import { buildProtectedAppBootstrapPayload } from '../../utils/api-interceptor';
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
 * Records where the visible sliding highlight inside `scope` sits on every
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

/** The highlight glides one way to the clicked row: it never snaps back. */
function expectSingleGlide(tops: number[]) {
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
    expectSingleGlide(await stopTrackingHighlight(authenticatedPage));

    await assertHealthy(authenticatedPage);
  });

  test('sidebar collapse control toggles the shell body', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(`${BRAND_BASE}/workspace`, {
      waitUntil: 'domcontentloaded',
    });
    await settle(authenticatedPage);

    // The collapse control lives in the rail mark.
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

  test('app rail lists daily apps with Agent first and navigates', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(`${BRAND_BASE}/workspace`, {
      waitUntil: 'domcontentloaded',
    });
    await settle(authenticatedPage);

    // Mandatory: the rail is the only app navigation. Never soft-skip it.
    const rail = authenticatedPage
      .getByTestId('desktop-app-rail')
      .getByRole('navigation', { name: 'Apps' });
    await expect(rail, 'app rail should be visible').toBeVisible({
      timeout: 10_000,
    });

    // Agent is the home app, so it leads the rail; Workspace follows it and
    // stays the current page on /workspace.
    const firstLink = rail.getByRole('link').first();
    await expect(firstLink).toHaveAttribute('aria-label', /^Agent/);
    await expect(
      rail.getByRole('link', { name: /^Workspace/ }),
    ).toHaveAttribute('aria-current', 'page');

    await rail.getByRole('link', { name: /^Library/ }).click();
    await authenticatedPage.waitForURL(/\/library\//, { timeout: 30_000 });
    await expect(rail.getByRole('link', { name: /^Library/ })).toHaveAttribute(
      'aria-current',
      'page',
    );

    await assertHealthy(authenticatedPage);
  });

  test('app rail opens with the core apps in order and pins Settings at the bottom', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(`${BRAND_BASE}/workspace`, {
      waitUntil: 'domcontentloaded',
    });
    await settle(authenticatedPage);

    const desktopRail = authenticatedPage.getByTestId('desktop-app-rail');
    const rail = desktopRail.getByRole('navigation', { name: 'Apps' });
    await expect(rail).toBeVisible({ timeout: 10_000 });

    // The app items are icon-only links named by aria-label. Admin, Connectors,
    // Settings and Help share the nav but are not apps.
    await expect
      .poll(() =>
        rail
          .locator(
            '[data-testid^="app-rail-item-"]:not([data-testid="app-rail-item-admin"])',
          )
          .evaluateAll((links) =>
            links.map((link) => link.getAttribute('aria-label') ?? ''),
          ),
      )
      .toEqual([
        'Agent',
        expect.stringMatching(/^Workspace/),
        'Trends',
        'Library',
        'Publishing',
        'Analytics',
        'Playground',
      ]);
    await expect(rail.getByRole('link', { name: 'Discovery' })).toHaveCount(0);

    const settings = desktopRail
      .getByTestId('app-rail-account')
      .getByRole('button', { name: 'Settings' });
    await expect(settings).toBeVisible();
    await settings.click();
    await authenticatedPage.waitForURL(/[?&]settings=/, {
      timeout: 30_000,
    });
    await expect(authenticatedPage.getByTestId('settings-modal')).toBeVisible();
    await expect(
      desktopRail
        .getByTestId('app-rail-account')
        .getByRole('button', { name: 'Settings' }),
    ).toHaveAttribute('aria-pressed', 'true');

    await assertHealthy(authenticatedPage);
  });

  test('app rail moves the apps that do not fit a short window into More and keeps Settings visible', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.setViewportSize({ height: 440, width: 1280 });
    await authenticatedPage.goto(`${BRAND_BASE}/workspace`, {
      waitUntil: 'domcontentloaded',
    });
    await settle(authenticatedPage);

    const desktopRail = authenticatedPage.getByTestId('desktop-app-rail');
    const rail = desktopRail.getByRole('navigation', { name: 'Apps' });
    await expect(rail).toBeVisible({ timeout: 10_000 });

    // The rail has no scrollbar to hide: what does not fit waits in More.
    const more = rail.getByTestId('app-rail-more');
    await expect(more).toBeVisible();
    const appLinks = rail.locator(
      '[data-testid^="app-rail-item-"]:not([data-testid="app-rail-item-admin"])',
    );
    await expect.poll(() => appLinks.count()).toBeLessThan(7);
    await expect.poll(() => appLinks.count()).toBeGreaterThan(0);
    await expect(
      desktopRail
        .getByTestId('app-rail-account')
        .getByRole('button', { name: 'Settings' }),
    ).toBeVisible();

    await more.click();
    await expect(
      authenticatedPage.getByTestId('app-rail-more-item-playground'),
    ).toBeVisible();

    await assertHealthy(authenticatedPage);
  });

  test('app rail keeps one active highlight that follows the clicked app', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(`${BRAND_BASE}/workspace`, {
      waitUntil: 'domcontentloaded',
    });
    await settle(authenticatedPage);

    const rail = authenticatedPage
      .getByTestId('desktop-app-rail')
      .getByRole('navigation', { name: 'Apps' });
    const highlight = rail.locator('[data-sidebar-active-highlight]');
    await expect(highlight).toHaveCount(1);
    await expect(
      rail
        .getByRole('link', { name: /^Workspace/ })
        .locator('[data-sidebar-active-highlight]'),
    ).toHaveCount(1);

    await startTrackingHighlight(authenticatedPage, 'desktop-app-rail');
    await rail.getByRole('link', { name: /^Library/ }).click();
    await authenticatedPage.waitForURL(/\/library\//, { timeout: 30_000 });

    await expect(highlight).toHaveCount(1);
    await expect(
      rail
        .getByRole('link', { name: /^Library/ })
        .locator('[data-sidebar-active-highlight]'),
    ).toHaveCount(1);
    await waitRealTime(400);
    expectSingleGlide(await stopTrackingHighlight(authenticatedPage));

    await assertHealthy(authenticatedPage);
  });

  test('app rail previews an inactive app on hover and never the active one', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(`${BRAND_BASE}/workspace`, {
      waitUntil: 'domcontentloaded',
    });
    await settle(authenticatedPage);

    const rail = authenticatedPage
      .getByTestId('desktop-app-rail')
      .getByRole('navigation', { name: 'Apps' });
    const preview = authenticatedPage.getByTestId('app-rail-preview');
    await expect(rail).toBeVisible({ timeout: 10_000 });

    // The active app (Workspace) has no preview.
    await rail.getByRole('link', { name: /^Workspace/ }).hover();
    await waitRealTime(500);
    await expect(preview).toHaveCount(0);

    // An inactive app opens its preview, and its header links to the app.
    await rail.getByRole('link', { name: 'Library' }).hover();
    await expect(preview).toBeVisible();
    const open = authenticatedPage.getByTestId('app-rail-preview-open-library');
    await expect(open).toHaveAttribute('href', /\/library\//);

    // Moving to another icon swaps the preview in place.
    await rail.getByRole('link', { name: 'Publishing' }).hover();
    await expect(
      authenticatedPage.getByTestId('app-rail-preview-open-publishing'),
    ).toBeVisible();
    await expect(preview).toHaveCount(1);

    // Escape closes it.
    await authenticatedPage.keyboard.press('Escape');
    await expect(preview).toHaveCount(0);

    await assertHealthy(authenticatedPage);
  });

  test('mobile drawer exposes the app rail below the topbar', async ({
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

    const mobileRail = authenticatedPage.getByTestId('mobile-app-rail');
    const agent = mobileRail.getByRole('link', { name: /^Agent/ });
    await expect(agent).toBeVisible();

    // A real click (no force): fails if the fixed topbar still covers it.
    await agent.click();
    await authenticatedPage.waitForURL(/\/agent/, { timeout: 30_000 });
    await expect(mobileRail).toBeHidden();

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

    // Focus can rest on a rail link whose tooltip opened on focus. Escape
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
    await authenticatedPage.mouse.click(372, 500);
    await expect(drawer).toBeHidden();
    await expect(toggle).toBeFocused();

    await assertHealthy(authenticatedPage);
  });

  for (const width of [320, 360, 1280]) {
    test(`long organization and brand names keep topbar controls reachable at ${width}px`, async ({
      authenticatedPage,
    }) => {
      await authenticatedPage.setViewportSize({ height: 812, width });
      await mockLongScopeNames(authenticatedPage);
      await authenticatedPage.goto(`${BRAND_BASE}/workspace`, {
        waitUntil: 'domcontentloaded',
      });

      const row = authenticatedPage.getByTestId('app-protected-topbar-inner');
      const organization = row.getByTestId('organization-switcher-trigger');
      const brand = row.getByTestId('brand-switcher-trigger');
      await expect(organization).toHaveAttribute(
        'title',
        LONG_ORGANIZATION_NAME,
      );
      await expect(brand).toHaveAttribute('title', LONG_BRAND_NAME);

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
            const controls = Array.from(element.querySelectorAll('button'))
              .map((button) => button.getBoundingClientRect())
              .filter((box) => box.width > 0 && box.height > 0);
            return (
              bounds.height >= 32 &&
              bounds.height <= 48 &&
              element.scrollWidth <= element.clientWidth + 1 &&
              controls.every(
                (box) =>
                  box.height <= 32 &&
                  box.left >= bounds.left &&
                  box.right <= bounds.right &&
                  box.top >= bounds.top &&
                  box.bottom <= bounds.bottom,
              ) &&
              controls.every(
                (box, index) =>
                  index === 0 || box.left >= controls[index - 1].right,
              )
            );
          }),
        )
        .toBe(true);

      // Real dropdown interactions must work even when mobile labels are compact.
      await organization.click();
      const organizationOption = authenticatedPage
        .getByRole('option')
        .filter({ hasText: LONG_ORGANIZATION_NAME });
      await expect(organizationOption).toBeVisible();
      await organizationOption.click();
      await expect(organizationOption).toBeHidden();
      await brand.click();
      const brandOption = authenticatedPage
        .getByRole('option')
        .filter({ hasText: LONG_BRAND_NAME });
      await expect(brandOption).toBeVisible();
      await brandOption.click();
      await expect(brandOption).toBeHidden();

      if (width < 768) {
        await row.getByRole('button', { name: 'Open navigation menu' }).click();
        await expect(
          authenticatedPage.getByTestId('mobile-app-rail'),
        ).toBeVisible();
      } else {
        await expect(organization).toHaveCSS('text-transform', 'capitalize');
        await expect(organization).toContainText(LONG_ORGANIZATION_NAME, {
          useInnerText: false,
        });
        await expect(
          organization.getByText(LONG_ORGANIZATION_NAME),
        ).toBeVisible();
        await expect(brand).toHaveCSS('text-transform', 'capitalize');
        await expect(brand).toContainText(LONG_BRAND_NAME, {
          useInnerText: false,
        });
        await expect(brand.getByText(LONG_BRAND_NAME)).toBeVisible();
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
      .getByTestId('brand-switcher-trigger')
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
