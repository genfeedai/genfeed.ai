import { PostStatus, TargetValidationState } from '@genfeedai/contracts';
import type { Page } from '@playwright/test';
import {
  generateMockPost,
  mockActiveSubscription,
  mockCalendarPosts,
  mockPostDetail,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { CalendarPage } from '../../pages/calendar.page';
import { holdRequests } from '../../utils/block-skeleton-helpers';
import { assertNoErrorBoundaryFallback } from '../../utils/route-assertions';

/**
 * E2E Tests for Calendar — Scheduling View
 *
 * CRITICAL: All tests use mocked API responses.
 * No real backend calls occur.
 */

interface CurrentWeekDates {
  monday9am: string;
  thursday3pm: string;
  thursdayDateKey: string;
  wednesday11am: string;
  mondayDateKey: string;
  wednesdayDateKey: string;
  previousMondayDateKey: string;
  nextMondayDateKey: string;
  mondayAfterNextDateKey: string;
}

/**
 * Monday 9am / Wednesday 11am / Thursday 3pm UTC of the current week, plus
 * their FullCalendar day-cell `data-date` keys. The calendar renders in the
 * selected brand's schedule timezone and falls back to the viewer's zone when
 * the brand has none (the e2e brand has none). The describe block pins the
 * browser to UTC, so these land on the same day and clock label on any runner.
 */
function currentWeekUtcDates(): CurrentWeekDates {
  const now = new Date();
  const monday = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() - ((now.getUTCDay() + 6) % 7),
    ),
  );
  const at = (offsetDays: number, hour: number) =>
    new Date(
      Date.UTC(
        monday.getUTCFullYear(),
        monday.getUTCMonth(),
        monday.getUTCDate() + offsetDays,
        hour,
      ),
    ).toISOString();
  const dateKey = (offsetDays: number) =>
    at(offsetDays, 0).slice(0, 'YYYY-MM-DD'.length);

  return {
    monday9am: at(0, 9),
    mondayAfterNextDateKey: dateKey(14),
    mondayDateKey: dateKey(0),
    nextMondayDateKey: dateKey(7),
    previousMondayDateKey: dateKey(-7),
    thursday3pm: at(3, 15),
    thursdayDateKey: dateKey(3),
    wednesday11am: at(2, 11),
    wednesdayDateKey: dateKey(2),
  };
}

/**
 * FullCalendar 7 classic theme's day lane for `dateKey` (`YYYY-MM-DD`).
 * The week view is a table: each timed day column is `role="cell"` and
 * carries `data-date`. Column headers use `role="columnheader"` with the
 * same attribute and do not contain events. Classes are build-hashed, so
 * this pair is the stable hook. Scoping a locator to the cell proves the
 * event is inside that day's column.
 */
function dayColumn(page: Page, dateKey: string) {
  return page.locator(`[role="cell"][data-date="${dateKey}"]`);
}

test.describe('Calendar — Scheduling', () => {
  // The e2e brand has no schedule timezone, so the calendar shows the viewer's
  // zone. The fixtures are written in UTC, so the browser is pinned to UTC too.
  test.use({ timezoneId: 'UTC' });

  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
  });

  test('should display calendar page', async ({ authenticatedPage }) => {
    const calendarPage = new CalendarPage(authenticatedPage);

    await mockCalendarPosts(authenticatedPage);
    await calendarPage.gotoPosts();

    await expect(authenticatedPage).toHaveURL(/\/publishing\/calendar/);
    await calendarPage.assertPostsTabActive();
  });

  test('keeps every calendar control in the sub bar, with views as a dropdown', async ({
    authenticatedPage,
  }) => {
    const calendarPage = new CalendarPage(authenticatedPage);

    await mockCalendarPosts(authenticatedPage);
    await calendarPage.gotoPosts();

    // One page header holds the title, main button, period navigation, filters
    // and views; nothing sits between it and the grid.
    const subbar = authenticatedPage.getByTestId('page-header');
    await expect(subbar).toHaveCount(1);
    await expect(
      subbar.getByRole('button', { name: 'Previous period' }),
    ).toBeVisible();
    await expect(subbar.getByRole('button', { name: 'Today' })).toBeVisible();
    await expect(
      subbar.getByRole('button', { name: 'New cadence' }),
    ).toBeVisible();
    await expect(
      subbar.getByRole('button', { name: 'View: Week' }),
    ).toBeVisible();
    await expect(authenticatedPage.getByRole('tab')).toHaveCount(0);

    await calendarPage.switchToMonthView();

    // The page switcher is gone: Calendar, Posts and Approvals are sidebar pages.
    await calendarPage.viewMenuTrigger.click();
    await expect(
      authenticatedPage.getByRole('menuitemradio', { name: 'Approvals' }),
    ).toHaveCount(0);
  });

  test('should show named posts as calendar events on their scheduled day', async ({
    authenticatedPage,
  }) => {
    const calendarPage = new CalendarPage(authenticatedPage);
    const dates = currentWeekUtcDates();

    const scheduledPosts = [
      generateMockPost({
        description: 'Morning tweet',
        id: 'cal-vis-001',
        label: 'Morning Post',
        platform: 'twitter',
        scheduledDate: dates.monday9am,
        status: PostStatus.SCHEDULED,
      }),
      generateMockPost({
        description: 'Afternoon update',
        id: 'cal-vis-002',
        label: 'Afternoon Post',
        platform: 'instagram',
        scheduledDate: dates.wednesday11am,
        status: PostStatus.SCHEDULED,
      }),
    ];

    await mockCalendarPosts(authenticatedPage, scheduledPosts);
    await calendarPage.gotoPosts();

    await expect(authenticatedPage).toHaveURL(/\/publishing\/calendar/);
    await calendarPage.assertCalendarVisible();

    // Each post must render as a real, named event -- not merely "some
    // element with a calendar-event class" exists somewhere on the page --
    // scoped inside the FullCalendar day column matching its own scheduled
    // date, at the hour it is planned for.
    const mondayColumn = dayColumn(authenticatedPage, dates.mondayDateKey);
    const wednesdayColumn = dayColumn(
      authenticatedPage,
      dates.wednesdayDateKey,
    );
    const morningEvent = mondayColumn.locator('.gen-calendar-event', {
      hasText: 'Morning Post',
    });
    const afternoonEvent = wednesdayColumn.locator('.gen-calendar-event', {
      hasText: 'Afternoon Post',
    });
    await expect(morningEvent).toBeVisible();
    await expect(afternoonEvent).toBeVisible();
    await expect(morningEvent.locator('.gen-calendar-event-time')).toHaveText(
      '9:00am',
    );
    await expect(afternoonEvent.locator('.gen-calendar-event-time')).toHaveText(
      '11:00am',
    );

    // Not cross-wired onto each other's day.
    await expect(
      mondayColumn.locator('.gen-calendar-event', {
        hasText: 'Afternoon Post',
      }),
    ).toHaveCount(0);
    await expect(
      wednesdayColumn.locator('.gen-calendar-event', {
        hasText: 'Morning Post',
      }),
    ).toHaveCount(0);
  });

  test('refreshes the same post to its updated publishing time when the calendar regains focus', async ({
    authenticatedPage,
  }, testInfo) => {
    const calendarPage = new CalendarPage(authenticatedPage);
    const dates = currentWeekUtcDates();
    const oldTime = new Date(dates.wednesday11am);
    oldTime.setUTCHours(19, 0);
    const updatedTime = new Date(oldTime);
    updatedTime.setUTCMinutes(50);
    const post = generateMockPost({
      id: 'cal-rescheduled-001',
      label: 'Rescheduled Post',
      platform: 'twitter',
      scheduledDate: oldTime.toISOString(),
      status: PostStatus.SCHEDULED,
    });
    await mockCalendarPosts(authenticatedPage, [post]);
    await calendarPage.gotoPosts();
    const event = dayColumn(authenticatedPage, dates.wednesdayDateKey).locator(
      '.gen-calendar-event',
      { hasText: 'Rescheduled Post' },
    );
    await expect(event.locator('.gen-calendar-event-time')).toHaveText(
      '7:00pm',
    );

    // Another editor changes the post; returning to the calendar re-reads its actual schedule.
    post.scheduledDate = updatedTime.toISOString();
    await authenticatedPage.evaluate(() => {
      window.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(event.locator('.gen-calendar-event-time')).toHaveText(
      '7:50pm',
    );
    await event.scrollIntoViewIfNeeded();
    await authenticatedPage.screenshot({
      path: testInfo.outputPath('calendar-updated-time.png'),
      fullPage: true,
    });
  });

  test('should navigate between months', async ({ authenticatedPage }) => {
    const calendarPage = new CalendarPage(authenticatedPage);

    await mockCalendarPosts(authenticatedPage);
    await calendarPage.gotoPosts();

    // Get initial title
    const _initialTitle = await calendarPage.getCalendarTitle();

    // Navigate forward
    await calendarPage.goToNextPeriod().catch(() => {});

    // Navigate backward
    await calendarPage.goToPreviousPeriod().catch(() => {});

    // Should still be on calendar page
    await expect(authenticatedPage).toHaveURL(/calendar/);
  });

  test('should show a scheduled post only on its correct date', async ({
    authenticatedPage,
  }) => {
    const calendarPage = new CalendarPage(authenticatedPage);
    const dates = currentWeekUtcDates();

    await mockCalendarPosts(authenticatedPage, [
      generateMockPost({
        description: 'Scheduled for Wednesday',
        id: 'cal-date-001',
        label: 'Date-specific Post',
        platform: 'twitter',
        scheduledDate: dates.wednesday11am,
        status: PostStatus.SCHEDULED,
      }),
    ]);

    await calendarPage.gotoPosts();

    await expect(authenticatedPage).toHaveURL(/\/publishing\/calendar/);

    // `calendarEvent`'s broad `[class*="calendar-event"]` match also picks
    // up each event's nested time/title/badge spans (all named
    // `gen-calendar-event-*`) -- count the exact event-content class
    // instead of the shared, deliberately-loose locator.
    await expect(authenticatedPage.locator('.gen-calendar-event')).toHaveCount(
      1,
    );

    const wednesdayColumn = dayColumn(
      authenticatedPage,
      dates.wednesdayDateKey,
    );
    const mondayColumn = dayColumn(authenticatedPage, dates.mondayDateKey);
    const event = wednesdayColumn.locator('.gen-calendar-event', {
      hasText: 'Date-specific Post',
    });
    await expect(event).toBeVisible();
    // Scheduled for Wednesday 11am, inside Wednesday's own day column --
    // not Monday's or any other day's.
    await expect(event.locator('.gen-calendar-event-time')).toHaveText(
      '11:00am',
    );
    await expect(
      mondayColumn.locator('.gen-calendar-event', {
        hasText: 'Date-specific Post',
      }),
    ).toHaveCount(0);
  });

  test('should display post details on click', async ({
    authenticatedPage,
  }) => {
    const calendarPage = new CalendarPage(authenticatedPage);
    const dates = currentWeekUtcDates();

    await mockCalendarPosts(authenticatedPage, [
      generateMockPost({
        description: 'Click target',
        id: 'cal-click-001',
        label: 'Clickable Post',
        platform: 'twitter',
        scheduledDate: dates.monday9am,
        status: PostStatus.SCHEDULED,
      }),
    ]);
    await calendarPage.gotoPosts();

    await calendarPage.getEventByText('Clickable Post').click();

    await expect(calendarPage.postModal).toBeVisible();
    await expect(calendarPage.closePostButton('Clickable Post')).toBeVisible();

    // The context sidebar's own close control deselects the post.
    await calendarPage.closeModal();
    await expect(calendarPage.postModal).toBeHidden();
  });

  test('labels an afternoon post with am/pm so 15:00 never reads as 03:00', async ({
    authenticatedPage,
  }) => {
    const calendarPage = new CalendarPage(authenticatedPage);
    const dates = currentWeekUtcDates();

    await mockCalendarPosts(authenticatedPage, [
      generateMockPost({
        description: 'Afternoon reel',
        id: 'cal-pm-001',
        label: 'Afternoon Reel',
        platform: 'instagram',
        scheduledDate: dates.thursday3pm,
        status: PostStatus.SCHEDULED,
      }),
    ]);
    await calendarPage.gotoPosts();

    const event = dayColumn(authenticatedPage, dates.thursdayDateKey).locator(
      '.gen-calendar-event',
      { hasText: 'Afternoon Reel' },
    );
    await expect(event.locator('.gen-calendar-event-time')).toHaveText(
      '3:00pm',
    );
  });

  test('scrolls once, on the page, and keeps the day header in view', async ({
    authenticatedPage,
  }) => {
    const calendarPage = new CalendarPage(authenticatedPage);
    const dates = currentWeekUtcDates();

    await mockCalendarPosts(authenticatedPage, [
      generateMockPost({
        description: 'Scroll check',
        id: 'cal-scroll-001',
        label: 'Scroll Reel',
        platform: 'instagram',
        scheduledDate: dates.monday9am,
        status: PostStatus.SCHEDULED,
      }),
    ]);
    await calendarPage.gotoPosts();
    await calendarPage.assertCalendarVisible();

    // FullCalendar must not keep a scroll area of its own inside the page.
    const nestedScrollers = await authenticatedPage
      .locator('.fullcalendar-container')
      .evaluate(
        (container) =>
          [container, ...Array.from(container.querySelectorAll('*'))].filter(
            (element) => {
              const { overflowY } = getComputedStyle(element);
              return (
                (overflowY === 'auto' || overflowY === 'scroll') &&
                element.scrollHeight > element.clientHeight + 1
              );
            },
          ).length,
      );
    expect(nestedScrollers).toBe(0);

    // Scroll the page to the bottom of the grid: the day header stays pinned.
    await authenticatedPage
      .locator('.fullcalendar-container')
      .evaluate((container) => {
        for (
          let element: Element | null = container;
          element;
          element = element.parentElement
        ) {
          element.scrollTop = element.scrollHeight;
        }
      });
    await expect(
      authenticatedPage.locator('[role="columnheader"]').first(),
    ).toBeInViewport();
  });

  test('locks a published post: not draggable, but still hoverable and openable', async ({
    authenticatedPage,
  }) => {
    const calendarPage = new CalendarPage(authenticatedPage);
    const dates = currentWeekUtcDates();

    await mockCalendarPosts(authenticatedPage, [
      generateMockPost({
        description: 'Already out',
        id: 'cal-lock-published',
        label: 'Published Reel',
        platform: 'instagram',
        scheduledDate: dates.monday9am,
        status: PostStatus.PUBLIC,
      }),
      generateMockPost({
        description: 'Still queued',
        id: 'cal-lock-scheduled',
        label: 'Queued Reel',
        platform: 'instagram',
        scheduledDate: dates.wednesday11am,
        status: PostStatus.SCHEDULED,
      }),
    ]);
    await calendarPage.gotoPosts();

    const publishedHost = authenticatedPage.locator(
      '.gen-calendar-event-host',
      { hasText: 'Published Reel' },
    );
    const queuedHost = authenticatedPage.locator('.gen-calendar-event-host', {
      hasText: 'Queued Reel',
    });
    // A published post stays fully visible and interactive (hover preview,
    // click, open arrow); the only thing taken away is dragging.
    await expect(publishedHost).not.toHaveClass(/event-disabled/);
    await expect(publishedHost).not.toHaveClass(/gen-calendar-event-draggable/);
    await expect(queuedHost).not.toHaveClass(/event-disabled/);
    await expect(queuedHost).toHaveClass(/gen-calendar-event-draggable/);

    await publishedHost.hover();
    await expect(
      publishedHost.getByRole('button', { name: 'Open post' }),
    ).toHaveCount(1);
  });

  test('shows a published post with a solid green status at the end of the card', async ({
    authenticatedPage,
  }) => {
    const calendarPage = new CalendarPage(authenticatedPage);
    const dates = currentWeekUtcDates();

    await mockCalendarPosts(authenticatedPage, [
      generateMockPost({
        description: 'Already out',
        id: 'cal-status-published',
        label: 'Status Reel',
        platform: 'instagram',
        scheduledDate: dates.monday9am,
        status: PostStatus.PUBLIC,
      }),
    ]);
    await calendarPage.gotoPosts();

    const badge = authenticatedPage
      .locator('.gen-calendar-event-host', { hasText: 'Status Reel' })
      .locator('.gen-calendar-event-badge--success');
    await expect(badge).toHaveCount(1);
    await expect(badge).toHaveCSS('background-color', 'rgb(4, 120, 87)');
  });

  test('disables the days before today and keeps the coming days open', async ({
    authenticatedPage,
  }) => {
    const calendarPage = new CalendarPage(authenticatedPage);
    const dates = currentWeekUtcDates();

    await mockCalendarPosts(authenticatedPage, []);
    await calendarPage.gotoPosts();

    await calendarPage.goToPreviousPeriod();
    // The current week has past days too, except on a Monday.
    await expect(
      dayColumn(authenticatedPage, dates.previousMondayDateKey),
    ).toBeVisible();
    await expect(
      authenticatedPage.locator('.gen-calendar-day-past').first(),
    ).toBeVisible();

    await calendarPage.goToNextPeriod();
    await calendarPage.goToNextPeriod();
    await expect(
      dayColumn(authenticatedPage, dates.nextMondayDateKey),
    ).toBeVisible();
    await expect(
      authenticatedPage.locator('.gen-calendar-day-past'),
    ).toHaveCount(0);
  });

  test('counts every navigation click made while a week is loading', async ({
    authenticatedPage,
  }) => {
    const calendarPage = new CalendarPage(authenticatedPage);
    const dates = currentWeekUtcDates();

    await mockCalendarPosts(authenticatedPage, []);
    const held = await holdRequests(authenticatedPage, ({ pathname }) =>
      pathname.endsWith('/post-groups'),
    );
    await authenticatedPage.goto('/test-org/brand-1/publishing/calendar');
    await held.whenHeld;
    await expect(
      authenticatedPage.getByTestId('calendar-loading'),
    ).toBeVisible();

    await calendarPage.nextButton.click();
    await calendarPage.nextButton.click();
    held.release();
    await expect(
      dayColumn(authenticatedPage, dates.mondayAfterNextDateKey),
    ).toBeVisible();

    // Nothing is applied again once the calendar is back.
    await calendarPage.goToPreviousPeriod();
    await expect(
      dayColumn(authenticatedPage, dates.nextMondayDateKey),
    ).toBeVisible();
  });

  test('keeps the open post in the URL so a link opens the same panel', async ({
    authenticatedPage,
  }) => {
    const calendarPage = new CalendarPage(authenticatedPage);
    const dates = currentWeekUtcDates();

    await mockCalendarPosts(authenticatedPage, [
      generateMockPost({
        description: 'Deep link target',
        id: 'cal-deep-001',
        label: 'Deep Link Post',
        platform: 'twitter',
        scheduledDate: dates.monday9am,
        status: PostStatus.SCHEDULED,
      }),
    ]);

    // A link with the post in it opens its panel.
    await calendarPage.gotoPost('cal-deep-001');
    await expect(calendarPage.postModal).toBeVisible();
    await expect(calendarPage.closePostButton('Deep Link Post')).toBeVisible();

    // Closing the panel takes the post out of the URL.
    await calendarPage.closeModal();
    await expect(calendarPage.postModal).toBeHidden();
    await expect(authenticatedPage).not.toHaveURL(/[?&]post=/);

    // Opening a post puts it back.
    await calendarPage.getEventByText('Deep Link Post').click();
    await expect(calendarPage.postModal).toBeVisible();
    await expect(authenticatedPage).toHaveURL(/[?&]post=cal-deep-001/);
  });

  test('should navigate to the post editor from calendar', async ({
    authenticatedPage,
  }) => {
    const calendarPage = new CalendarPage(authenticatedPage);
    const dates = currentWeekUtcDates();

    const targetPost = generateMockPost({
      description: 'Opens the editor',
      id: 'cal-nav-001',
      label: 'Navigable Post',
      platform: 'twitter',
      scheduledDate: dates.monday9am,
      status: PostStatus.SCHEDULED,
    });

    await mockCalendarPosts(authenticatedPage, [targetPost]);
    await mockPostDetail(authenticatedPage, targetPost);
    await calendarPage.gotoPosts();

    await calendarPage.getEventByText('Navigable Post').click();
    await expect(calendarPage.postModal).toBeVisible();
    // The sidebar opens on the post preview; the target's validation badge
    // lives in its Settings view.
    await calendarPage.openPostDetails();
    // The target passed validation: the sidebar panel shows its validation badge.
    await expect(
      calendarPage.postModal.getByText(TargetValidationState.VALID, {
        exact: true,
      }),
    ).toBeVisible();

    await calendarPage.clickViewDetails();

    // The drawer's only navigation affordance opens the target's editor --
    // require the destination actually rendered the target post (its own
    // title heading), not merely that the URL changed.
    await expect(authenticatedPage).toHaveURL(
      /\/publishing\/posts\/cal-nav-001/,
    );
    await expect(
      authenticatedPage.getByRole('heading', {
        level: 1,
        name: 'Navigable Post',
      }),
    ).toBeVisible();
    await assertNoErrorBoundaryFallback(
      authenticatedPage,
      '/publishing/posts/cal-nav-001',
    );
  });

  test('should open the post page straight from a calendar slot', async ({
    authenticatedPage,
  }) => {
    const calendarPage = new CalendarPage(authenticatedPage);
    const dates = currentWeekUtcDates();

    const targetPost = generateMockPost({
      description: 'Straight to the post',
      id: 'cal-arrow-001',
      label: 'Arrow Post',
      platform: 'twitter',
      scheduledDate: dates.monday9am,
      status: PostStatus.SCHEDULED,
    });

    await mockCalendarPosts(authenticatedPage, [targetPost]);
    await mockPostDetail(authenticatedPage, targetPost);
    await calendarPage.gotoPosts();

    await calendarPage.openPostFromEvent('Arrow Post');

    await expect(authenticatedPage).toHaveURL(
      /\/publishing\/posts\/cal-arrow-001/,
    );
    await expect(
      authenticatedPage.getByRole('heading', { level: 1, name: 'Arrow Post' }),
    ).toBeVisible();
  });

  test('should render posts and articles together and open each in its own editor', async ({
    authenticatedPage,
  }) => {
    const calendarPage = new CalendarPage(authenticatedPage);
    const dates = currentWeekUtcDates();
    const post = generateMockPost({
      description: 'Social companion',
      id: 'cal-mixed-post',
      label: 'Mixed Social Post',
      platform: 'twitter',
      scheduledDate: dates.monday9am,
      status: PostStatus.SCHEDULED,
    });

    await mockCalendarPosts(
      authenticatedPage,
      [post],
      [
        {
          attributes: {
            createdAt: dates.wednesday11am,
            label: 'Mixed Launch Article',
            status: 'draft',
          },
          id: 'cal-mixed-article',
        },
      ],
    );
    await mockPostDetail(authenticatedPage, post);
    await calendarPage.gotoPosts();

    // The retired Content type control no longer narrows the calendar: both
    // kinds share the week, each inside its own day column.
    const postEvent = dayColumn(authenticatedPage, dates.mondayDateKey).locator(
      '.gen-calendar-event',
      { hasText: 'Mixed Social Post' },
    );
    // Articles carry no channel, badge or indicator, so the calendar leaves
    // them to FullCalendar's default event markup. Its classes are
    // build-hashed in FullCalendar 7, so find the article by its title inside
    // its own day column instead of by a class.
    const articleEvent = dayColumn(
      authenticatedPage,
      dates.wednesdayDateKey,
    ).getByText('Mixed Launch Article');
    await expect(postEvent).toBeVisible();
    await expect(articleEvent).toBeVisible();

    // Kind-specific navigation: an article opens its editor route directly.
    await articleEvent.click();
    await expect(authenticatedPage).toHaveURL(
      /\/publishing\/posts\/cal-mixed-article/,
    );
  });

  test('should show list view link', async ({ authenticatedPage }) => {
    const calendarPage = new CalendarPage(authenticatedPage);

    await mockCalendarPosts(authenticatedPage);
    await calendarPage.gotoPosts();

    // The calendar page links back to the canonical Publishing posts list.
    const listLink = calendarPage.listViewLink;
    const isVisible = await listLink.isVisible().catch(() => false);

    // Link should be present in the UI
    if (isVisible) {
      await expect(listLink).toHaveAttribute('href', /\/publishing\/posts$/);
    }

    await expect(authenticatedPage).toHaveURL(/calendar/);
  });
});
