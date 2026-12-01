import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { Locator, Page } from '@playwright/test';
import { brandPath, sidebarLocator } from '../utils/app-chrome';
import { revealSearchFilters } from '../utils/filter-menu';

/**
 * Page Object Model for the Analytics Page
 *
 * Provides an abstraction layer for interacting with
 * analytics views: overview, trends, hooks, insights.
 *
 * @module analytics.page
 */
export class AnalyticsPage {
  readonly page: Page;
  readonly url = brandPath('/analytics');

  // Main layout
  readonly mainContent: Locator;

  // Navigation tabs — scoped to the primary sidebar landmark. The nav tree is
  // duplicated in the DOM for the mobile drawer, so an unscoped
  // `a[href*="analytics/trends"]` trips Playwright strict mode; `sidebarLocator`
  // already resolves to a single instance (same pattern as dashboard.page.ts /
  // admin.page.ts).
  readonly overviewTab: Locator;
  readonly trendsTab: Locator;
  readonly hooksTab: Locator;
  readonly insightsTab: Locator;

  // Insights feed card (`InsightListCard`) — the insights page renders a list
  // of AI-generated insights, not charts or metric cards.
  readonly insightsListCard: Locator;

  // Posts page card grid (`AnalyticsPostCard`).
  readonly postCards: Locator;

  // Filters
  readonly dateRangeSelector: Locator;

  // Loading
  readonly loadingSpinner: Locator;

  constructor(page: Page) {
    this.page = page;

    this.mainContent = page.locator('main, [data-testid="main-content"]');

    // Navigation — scoped inside the single resolved sidebar container.
    const sidebar = sidebarLocator(page);
    this.overviewTab = sidebar.getByRole('link', {
      exact: true,
      name: 'Overview',
    });
    this.trendsTab = sidebar.getByRole('link', {
      exact: true,
      name: 'Trends',
    });
    this.hooksTab = sidebar.getByRole('link', { exact: true, name: 'Hooks' });
    this.insightsTab = sidebar.getByRole('link', {
      exact: true,
      name: 'Insights',
    });

    this.insightsListCard = page.getByTestId('insight-list-card');
    this.postCards = page.getByTestId('analytics-post-card');

    // Filters
    // The layout's `FormDateRangePicker` trigger, labelled with the selected
    // range (e.g. "Sep 20 - Sep 26, 2026").
    // In the app top bar the picker reads as its preset ("Last 7 days").
    this.dateRangeSelector = page
      .getByTestId('section-topbar')
      .getByRole('button', {
        name: /^(Last \d+ days|This month|Last month|[A-Z][a-z]{2} \d{1,2}(, \d{4})? - [A-Z][a-z]{2} \d{1,2}, \d{4})$/,
      });

    // Loading
    this.loadingSpinner = page.locator(
      '[data-testid="loading"], .loading, .spinner',
    );
  }

  /**
   * A heading inside `main`. Analytics pages no longer carry a title of their
   * own (the shell breadcrumb is the only page title), so use this for the
   * headings that are real content, e.g. a table's section label, or for
   * pages outside the Analytics layout that still render their own title.
   */
  sectionHeading(name: string): Locator {
    return this.page
      .locator('main')
      .getByRole('heading', { exact: true, name });
  }

  /**
   * The page's identity: the leaf of the shell breadcrumb. Pair it with an
   * assertion on content the page itself renders, so an empty shell still
   * fails.
   */
  breadcrumbLeaf(label: string): Locator {
    return this.page
      .getByRole('navigation', { name: 'Breadcrumb' })
      .getByText(label, { exact: true });
  }

  /**
   * The shared "Filters" menu every Analytics page publishes into the subbar
   * (`AnalyticsFilterMenu`).
   */
  get filtersButton(): Locator {
    return this.page.getByRole('button', { name: /^Filters/ });
  }

  /**
   * Choose `option` of the single-choice facet `facet` from the Filters menu.
   * The menu closes once an option is picked.
   */
  async selectFilter(facet: string, option: string): Promise<void> {
    await revealSearchFilters(this.page);
    await this.filtersButton.click();
    await this.page
      .getByRole('menuitem', { name: new RegExp(`^${facet}`) })
      .click();
    await this.page
      .getByRole('menuitemradio', { exact: true, name: option })
      .click();
  }

  async goto(): Promise<void> {
    await this.page.goto(this.url);
    await this.waitForPageLoad();
  }

  async gotoSection(
    section: 'overview' | 'trends' | 'hooks' | 'insights' | 'accounts',
  ): Promise<void> {
    await this.page.goto(
      brandPath(
        section === 'trends'
          ? APP_ROUTES.DISCOVERY.TRENDS
          : `/analytics/${section}`,
      ),
    );
    await this.waitForPageLoad();
  }

  async waitForPageLoad(): Promise<void> {
    await this.page.waitForLoadState('domcontentloaded');
    await this.mainContent
      .waitFor({ state: 'visible', timeout: 15000 })
      .catch(() => {});

    const spinner = this.loadingSpinner;
    const isVisible = await spinner.isVisible().catch(() => false);
    if (isVisible) {
      await spinner.waitFor({
        state: 'hidden',
        timeout: 30000,
      });
    }
  }

  // These are client-side (Next.js Link) transitions, not full page loads —
  // `waitForLoadState('domcontentloaded')` alone can resolve immediately
  // against the *current* page and race the SPA route change. Wait on the
  // real signal (the URL actually changing) instead, matching
  // `DashboardPage`'s `#gotoOrClick` convention.
  async navigateToOverview(): Promise<void> {
    await this.overviewTab.click();
    // Exact overview pathname only — `(\/overview)?` being optional made
    // this match *every* analytics subroute (e.g. `/analytics/trends`),
    // so a stale page could satisfy this wait.
    await this.page.waitForURL(/\/analytics\/overview(?:[/?#]|$)/);
  }

  async navigateToTrends(): Promise<void> {
    // Trends (Discovery) is a core rail app: land on it by route, then use its
    // sidebar for the client-side transition to Trends.
    await this.page.goto(brandPath(APP_ROUTES.DISCOVERY.FEED));
    await sidebarLocator(this.page)
      .getByRole('link', { name: 'Trends', exact: true })
      .click();
    await this.page.waitForURL(/\/discovery\/trends(?:[/?#]|$)/);
  }

  async navigateToHooks(): Promise<void> {
    await this.hooksTab.click();
    await this.page.waitForURL(/\/analytics\/hooks(?:[/?#]|$)/);
  }

  async navigateToInsights(): Promise<void> {
    await this.insightsTab.click();
    await this.page.waitForURL(/\/analytics\/insights(?:[/?#]|$)/);
  }

  /** Pick one of the date range picker's presets (7, 30 or 90 days). */
  async selectDateRangePreset(days: 7 | 30 | 90): Promise<void> {
    await this.dateRangeSelector.click();
    // The trigger can read "Last 7 days" too: pick from the presets.
    await this.page
      .getByRole('group', { name: 'Quick date ranges' })
      .getByRole('button', { exact: true, name: `Last ${days} days` })
      .click();
  }
}
