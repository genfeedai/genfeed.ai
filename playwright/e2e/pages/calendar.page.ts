import { settle } from '@e2e/utils/interaction-helpers';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { Locator, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { brandPath } from '../utils/app-chrome';
import { assertNoErrorBoundaryFallback } from '../utils/route-assertions';

/**
 * Page Object Model for the Calendar Page
 *
 * Provides an abstraction layer for interacting with
 * the content calendar (posts and articles views).
 *
 * @module calendar.page
 */
export class CalendarPage {
  readonly page: Page;

  // Layout
  readonly mainContent: Locator;
  readonly loadingFallback: Locator;

  readonly calendarGrid: Locator;
  readonly calendarEvent: Locator;
  readonly calendarDayCell: Locator;

  // Navigation
  readonly prevButton: Locator;
  readonly nextButton: Locator;
  readonly todayButton: Locator;
  readonly monthLabel: Locator;

  // View dropdown
  readonly viewMenuTrigger: Locator;
  readonly weekViewButton: Locator;
  readonly monthViewButton: Locator;

  readonly listViewLink: Locator;

  // Modal
  readonly postModal: Locator;
  readonly postSidebarTitle: Locator;
  readonly modalCloseButton: Locator;
  readonly viewDetailsButton: Locator;
  readonly postMoreActionsButton: Locator;
  readonly postDetailsViewButton: Locator;

  constructor(page: Page) {
    this.page = page;

    this.mainContent = page.locator('main, [data-testid="main-content"]');
    this.loadingFallback = page.locator(
      '[data-testid="loading"], .loading, .spinner',
    );

    // Calendar grid elements
    this.calendarGrid = page.locator(
      '[data-testid="calendar-grid"],' +
        ' [data-testid="content-calendar"],' +
        ' .fc, .rbc-calendar, [class*="calendar"]',
    );
    this.calendarEvent = page.locator(
      '[data-testid="calendar-event"],' +
        ' .fc-event, .rbc-event,' +
        ' [class*="calendar-event"]',
    );
    this.calendarDayCell = page.locator(
      '.fc-daygrid-day, .rbc-day-bg,' + ' [data-testid="calendar-day"]',
    );

    // Navigation controls
    // By full name: a loose match also takes the sidebar's "Back" button.
    this.prevButton = page.getByRole('button', { name: 'Previous period' });
    this.nextButton = page.getByRole('button', { name: 'Next period' });
    this.todayButton = page.locator(
      'button:has-text("Today"),' + ' [data-testid="calendar-today"]',
    );
    // The custom toolbar (ContentCalendarView) renders `headerToolbar:
    // false` and its own h2 next to the nav buttons -- there is no
    // `.fc-toolbar-title` or `calendar-header`-classed wrapper any more.
    this.monthLabel = page.locator(
      '[data-testid="calendar-title"],' +
        ' .fc-toolbar-title,' +
        ' div:has(button[aria-label="Previous period"]) h2',
    );

    // Views are one dropdown in the sub bar, named for the active view
    // ("View: Week"); the options are menu radio items, never tabs.
    this.viewMenuTrigger = page.getByRole('button', { name: /^View: / });
    this.weekViewButton = page.getByRole('menuitemradio', { name: 'Week' });
    this.monthViewButton = page.getByRole('menuitemradio', { name: 'Month' });

    this.listViewLink = page.locator(
      `a[href$="${APP_ROUTES.PUBLISHING.POSTS}"]`,
    );

    // The selected post's detail lives in the shell's context sidebar
    // (`ReleaseDetailDrawer` registers it as a `post` selection). At >=1280px
    // that is the desktop rail, not a dialog; below it the same content is a
    // drawer. The panel unmounts on close, so it is the visibility signal.
    // It has no "View Details" control. Its view switcher is icon-only in the
    // sidebar header (Preview, Settings, Analytics, then a "..." menu), and the
    // one navigation affordance is the menu's "Open editor" link
    // (`pages.publishing.release.openEditor`). See #5381.
    this.postModal = page.locator('[data-testid="release-detail-panel"]');
    this.postSidebarTitle = page.locator(
      '[data-testid="context-sidebar-title"]',
    );
    // The topbar's Context toggle and the panel header's own toggle both close
    // it; the topbar one is used here because it is on every page.
    this.modalCloseButton = page.locator(
      '[data-testid="topbar-context-toggle"]',
    );
    const postHeaderActions = page.getByTestId(
      'context-sidebar-header-actions',
    );
    this.postMoreActionsButton = postHeaderActions.getByRole('button', {
      name: 'More actions',
    });
    this.postDetailsViewButton = postHeaderActions.getByRole('button', {
      name: 'Settings',
    });
    this.viewDetailsButton = page.getByRole('link', {
      name: 'Open post',
    });
  }

  // ── Navigation ──────────────────────────────────────────

  async gotoPosts(): Promise<void> {
    // A bare (org/brand-less) protected route resolves through the
    // proxy's hosted-mode-misconfiguration fallback, which can land on a
    // seeded `/default/default` workspace instead of the mocked-auth
    // `test-org/brand-1` one -- the same nondeterminism #5361 saw. Navigate
    // to the canonical mocked workspace deep link instead.
    await this.page.goto(brandPath(APP_ROUTES.PUBLISHING.CALENDAR));
    await this.waitForPageLoad();
  }

  /** The calendar with one post already open in the side panel (`?post=<id>`). */
  async gotoPost(releaseId: string): Promise<void> {
    await this.page.goto(
      `${brandPath(APP_ROUTES.PUBLISHING.CALENDAR)}?post=${encodeURIComponent(releaseId)}`,
    );
    await this.waitForPageLoad();
  }

  async waitForPageLoad(): Promise<void> {
    await this.page.waitForLoadState('domcontentloaded');
    await this.mainContent
      .waitFor({ state: 'visible', timeout: 15000 })
      .catch(() => {});
    const spinner = this.loadingFallback;
    const visible = await spinner.isVisible().catch(() => false);
    if (visible) {
      await spinner.waitFor({
        state: 'hidden',
        timeout: 30000,
      });
    }
    // A URL assertion alone can pass while the route rendered a caught
    // ErrorBoundary fallback instead of the real surface. See #5381.
    await assertNoErrorBoundaryFallback(
      this.page,
      new URL(this.page.url()).pathname,
    );
  }

  // ── Date navigation ────────────────────────────────────

  /** The grid goes away while a period loads; navigation needs it on screen. */
  private async waitForGrid(): Promise<void> {
    await settle(this.page);
    await expect(this.page.locator('[data-calendar-host]')).toBeVisible();
  }

  async goToPreviousPeriod(): Promise<void> {
    await this.waitForGrid();
    await this.prevButton.click();
    await settle(this.page);
  }

  async goToNextPeriod(): Promise<void> {
    await this.waitForGrid();
    await this.nextButton.click();
    await settle(this.page);
  }

  async goToToday(): Promise<void> {
    await this.todayButton.first().click();
    await settle(this.page);
  }

  async getCalendarTitle(): Promise<string> {
    return (await this.monthLabel.first().textContent()) || '';
  }

  // ── View toggles ───────────────────────────────────────

  async switchToWeekView(): Promise<void> {
    await this.viewMenuTrigger.click();
    await this.weekViewButton.click();
    await expect(this.viewMenuTrigger).toHaveAccessibleName('View: Week');
  }

  async switchToMonthView(): Promise<void> {
    await this.viewMenuTrigger.click();
    await this.monthViewButton.click();
    await expect(this.viewMenuTrigger).toHaveAccessibleName('View: Month');
  }

  // ── Calendar event interactions ────────────────────────

  async getEventCount(): Promise<number> {
    return await this.calendarEvent.count();
  }

  async clickEvent(index = 0): Promise<void> {
    await this.calendarEvent.nth(index).click();
  }

  async getEventText(index = 0): Promise<string> {
    return (await this.calendarEvent.nth(index).textContent()) || '';
  }

  /** Locates a specific rendered event by its title, not by fragile index. */
  getEventByText(title: string): Locator {
    return this.calendarEvent.filter({ hasText: title }).first();
  }

  // ── Modal interactions ─────────────────────────────────

  async isModalVisible(): Promise<boolean> {
    return await this.postModal.isVisible().catch(() => false);
  }

  async closeModal(): Promise<void> {
    // At >=1280px the detail is the right rail, closed from the topbar toggle;
    // below it the detail is a sheet that Escape dismisses.
    if ((this.page.viewportSize()?.width ?? 0) >= 1280) {
      await this.modalCloseButton.first().click();
    } else {
      await this.page.keyboard.press('Escape');
    }
    await this.postModal.waitFor({ state: 'hidden' });
  }

  /** The sidebar's "Open post" button goes to the post's own page. */
  async clickViewDetails(): Promise<void> {
    await this.viewDetailsButton.first().click();
  }

  /** The arrow a slot shows on hover goes to the post without the sidebar. */
  async openPostFromEvent(title: string): Promise<void> {
    const event = this.getEventByText(title);
    await event.hover();
    await event.getByRole('button', { name: 'Open post' }).click();
  }

  /** Swaps the sidebar from the post preview to its details and channels. */
  async openPostDetails(): Promise<void> {
    await this.postDetailsViewButton.click();
  }

  // ── Assertions ─────────────────────────────────────────

  async assertCalendarVisible(): Promise<void> {
    await expect(this.calendarGrid.first()).toBeVisible();
  }

  async assertEventsDisplayed(minCount = 1): Promise<void> {
    const count = await this.getEventCount();
    expect(count).toBeGreaterThanOrEqual(minCount);
  }

  async assertPostsTabActive(): Promise<void> {
    // The calendar is its own route under Publishing
    // (`/publishing/calendar`); assert it is not filtered to one of the
    // other content types (excluding
    // only 'article' let 'newsletter' through as "posts tab active" too).
    await expect(this.page).toHaveURL(
      (url) =>
        url.pathname.endsWith(APP_ROUTES.PUBLISHING.CALENDAR) &&
        url.searchParams.get('type') !== 'article' &&
        url.searchParams.get('type') !== 'newsletter',
    );
  }
}
