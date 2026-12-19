import { mockActiveSubscription } from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { pageIdentity } from '../../utils/app-chrome';
import { expectNoErrorOverlay } from '../../utils/route-assertions';

const BRAND_BASE = '/test-org/brand-1';

type PageContextContract = {
  route: string;
  currentApp:
    | 'analytics'
    | 'automation'
    | 'compose'
    | 'editor'
    | 'library'
    | 'newsletter'
    | 'publishing'
    | 'storyboard'
    | 'workspace';
  sectionLabel?: string;
  canvasHeading?: string;
  /** Defaults to 1; a prompt-first New pane titles itself with an h2. */
  canvasHeadingLevel?: number;
  /**
   * A single-page Studio app has no menu of its own (#6693), so the sidebar
   * keeps showing the threads under its pages. The page identity then lives in
   * the topbar breadcrumb and the canvas heading.
   */
  hasSecondaryNav?: false;
  /** Buttons matched by accessible name — survives icon-only compaction. */
  pageButtons?: string[];
  sidebarButtons?: string[];
  pageLabels?: string[];
  pageTitles?: string[];
  sidebarLabels?: string[];
};

const CONTRACTS: PageContextContract[] = [
  {
    route: `${BRAND_BASE}/workspace`,
    currentApp: 'workspace',
    sectionLabel: 'Workspace',
    pageTitles: ['Overview'],
  },
  {
    route: `${BRAND_BASE}/library/assets?type=image`,
    currentApp: 'library',
    sectionLabel: 'Library',
    sidebarLabels: ['Library', 'Assets'],
  },
  {
    // Studio tools are separate apps (#5502); a single-page one has no
    // menu in the sidebar (#6693).
    route: `${BRAND_BASE}/storyboard`,
    currentApp: 'storyboard',
    hasSecondaryNav: false,
    sectionLabel: 'Storyboard',
    pageTitles: ['Storyboard'],
  },
  {
    // The Remotion timeline is the Editor app (#5461).
    route: `${BRAND_BASE}/editor`,
    currentApp: 'editor',
    hasSecondaryNav: false,
    sectionLabel: 'Editor',
    // With no project yet the New pane is still the left column, so the
    // canvas shows the prompt hero.
    canvasHeading: 'What are we editing?',
    canvasHeadingLevel: 2,
    // The Editor app opens on its projects list, and its header names it.
    pageTitles: ['Projects'],
    pageButtons: ['Create project'],
  },
  {
    route: `${BRAND_BASE}/publishing`,
    currentApp: 'publishing',
    sectionLabel: 'Publishing',
    pageLabels: ['Not posted'],
    sidebarButtons: ['New post'],
  },
  {
    route: `${BRAND_BASE}/publishing/campaigns`,
    currentApp: 'publishing',
    sectionLabel: 'Publishing',
    pageTitles: ['Campaigns'],
  },
  {
    route: `${BRAND_BASE}/newsletter/subscribers`,
    currentApp: 'newsletter',
    sectionLabel: 'Newsletter',
    pageTitles: ['Newsletter'],
    sidebarLabels: ['Issues', 'Write', 'Subscribers', 'Analytics', 'Settings'],
  },
  {
    route: `${BRAND_BASE}/automation/agents`,
    currentApp: 'automation',
    sectionLabel: 'Automation',
    sidebarLabels: ['Overview', 'Workflows', 'Runs', 'Agents', 'Programs'],
  },
];

async function settle(page: Parameters<typeof expectNoErrorOverlay>[0]) {
  await page.waitForLoadState('domcontentloaded').catch(() => {});
  await page
    .waitForLoadState('networkidle', { timeout: 5_000 })
    .catch(() => {});
}

test.describe('Shell page context contract', () => {
  test.use({ navigateOnSetup: false });
  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
    // The Storyboard runs list is brand-scoped and has no default mock. Serve
    // the real empty collection so the page renders its onboarding instead of
    // an "Invalid JSON:API document" error state.
    await authenticatedPage.route(
      /\/brands\/brand-1\/storyboard-runs(?:\?.*)?$/,
      async (route) => {
        await route.fulfill({
          body: JSON.stringify({ data: [] }),
          contentType: 'application/json',
          status: 200,
        });
      },
    );
    // The newsletter audience starts empty on a fresh brand.
    await authenticatedPage.route(
      /\/brands\/brand-1\/newsletter\/(subscribers(?:\/stats)?|usage)(?:\?.*)?$/,
      async (route) => {
        const path = new URL(route.request().url()).pathname;
        const body = path.endsWith('/subscribers')
          ? { data: [], meta: { page: 1, pageSize: 50, total: 0 } }
          : path.endsWith('/stats')
            ? {
                data: {
                  active: 0,
                  bounced: 0,
                  complained: 0,
                  pending: 0,
                  total: 0,
                  unsubscribed: 0,
                },
              }
            : {
                data: {
                  emailLimit: null,
                  emailsThisMonth: 0,
                  plan: 'unlimited',
                  subscriberLimit: null,
                  subscribers: 0,
                },
              };
        await route.fulfill({
          body: JSON.stringify(body),
          contentType: 'application/json',
          status: 200,
        });
      },
    );
  });

  for (const contract of CONTRACTS) {
    test(`${contract.currentApp} context renders expected shell for ${contract.route}`, async ({
      authenticatedPage,
    }) => {
      await authenticatedPage.goto(contract.route, {
        waitUntil: 'domcontentloaded',
      });
      await settle(authenticatedPage);

      await expect(authenticatedPage).not.toHaveURL(/login|sign-in/);
      await expectNoErrorOverlay(authenticatedPage);

      if (contract.hasSecondaryNav === false) {
        // No menu of its own: the sidebar shows the threads instead.
        const appSidebar = authenticatedPage.getByTestId('app-sidebar');
        await expect(appSidebar).toBeVisible();
        await expect(appSidebar.getByTestId('sidebar-shell')).toHaveCount(0);
        await expect(
          appSidebar.getByTestId('agent-threads-panel'),
        ).toBeVisible();
        // The page names itself in its canvas or in the page header above it.
        await expect(
          authenticatedPage
            .getByRole('region', { name: 'Primary workspace canvas' })
            .or(authenticatedPage.getByTestId('page-header'))
            .getByRole('heading', {
              level: contract.canvasHeadingLevel ?? 1,
              name: contract.canvasHeading ?? contract.sectionLabel,
            }),
        ).toBeVisible();
      }

      const sidebar = authenticatedPage
        .getByTestId('desktop-sidebar-rail')
        .getByTestId('sidebar-shell');
      if (contract.hasSecondaryNav !== false) {
        await expect(sidebar).toBeVisible();
        await expect(sidebar).toHaveAttribute(
          'data-shell-current-app',
          contract.currentApp,
        );

        if (contract.sectionLabel !== undefined) {
          await expect(sidebar).toHaveAttribute(
            'data-shell-section-label',
            contract.sectionLabel,
          );
        } else {
          await expect(sidebar).toHaveAttribute('data-shell-section-label', '');
        }
      }

      for (const name of contract.sidebarButtons ?? []) {
        await expect(
          sidebar.getByRole('button', { exact: true, name }),
        ).toBeVisible();
      }
      for (const label of contract.sidebarLabels ?? []) {
        await expect(
          sidebar.getByText(label, { exact: true }).first(),
        ).toBeVisible();
      }

      // A page's own buttons sit in its canvas or in its page header.
      const pageSurface = authenticatedPage
        .getByRole('region', { name: 'Primary workspace canvas' })
        .or(authenticatedPage.getByTestId('page-header'));
      for (const name of contract.pageButtons ?? []) {
        await expect(
          pageSurface
            .getByRole('button', { exact: true, name })
            .filter({ visible: true })
            .first(),
        ).toBeVisible();
      }

      for (const label of contract.pageLabels ?? []) {
        await expect(
          authenticatedPage
            .getByRole('region', { name: 'Primary workspace canvas' })
            .getByText(label, { exact: true })
            .first(),
        ).toBeVisible();
      }
      for (const label of contract.pageTitles ?? []) {
        await expect(pageIdentity(authenticatedPage, label)).toBeVisible();
      }
    });
  }
});
