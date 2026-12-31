import { APP_ROUTES } from '@genfeedai/contracts/constants';
import {
  generateMockPost,
  mockActiveSubscription,
  mockAnalyticsData,
  mockBrandIdentityDefaults,
  mockCalendarPosts,
  mockPostDetail,
  mockPostsList,
  mockReviewQueue,
  mockWorkspaceTasks,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { AnalyticsPage } from '../../pages/analytics.page';
import { CalendarPage } from '../../pages/calendar.page';
import { OverviewPage } from '../../pages/overview.page';
import { PostsPage } from '../../pages/posts.page';
import { StudioPage } from '../../pages/studio.page';
import { pageIdentity } from '../../utils/app-chrome';
import { filtersTrigger } from '../../utils/filter-menu';

const contentLoopPost = generateMockPost({
  createdAt: '2025-02-18T09:00:00.000Z',
  description: 'Draft a publishable post from this winning concept.',
  id: 'post-core-loop-001',
  label: 'Core Loop Draft',
  platform: 'twitter',
  scheduledDate: '2025-02-20T10:30:00.000Z',
  status: 'scheduled',
  updatedAt: '2025-02-18T09:30:00.000Z',
});

const failedPost = generateMockPost({
  createdAt: '2025-02-21T08:00:00.000Z',
  description: 'This publish attempt failed and should stay editable.',
  id: 'post-core-loop-failed',
  label: 'Failed Publish Draft',
  platform: 'twitter',
  scheduledDate: '2025-02-22T14:15:00.000Z',
  status: 'failed',
  updatedAt: '2025-02-21T08:30:00.000Z',
});

test.describe('Core Content Loop', () => {
  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
    await mockBrandIdentityDefaults(authenticatedPage);
    await mockAnalyticsData(authenticatedPage);
    await mockPostsList(authenticatedPage, [contentLoopPost, failedPost]);
    await mockWorkspaceTasks(authenticatedPage);
  });

  test('workspace overview exposes the canonical workspace shell', async ({
    authenticatedPage,
  }) => {
    const overviewPage = new OverviewPage(authenticatedPage);

    await overviewPage.goto(APP_ROUTES.WORKSPACE.OVERVIEW);

    await expect(overviewPage.mainContent).toBeVisible();
    // The page header names the page; the menu's section label names the app.
    await expect(pageIdentity(authenticatedPage, 'Overview')).toBeVisible();

    const sidebar = authenticatedPage
      .getByTestId('desktop-sidebar-rail')
      .getByTestId('sidebar-shell');
    await expect(sidebar).toBeVisible();
    await expect(sidebar).toHaveAttribute(
      'data-shell-current-app',
      'workspace',
    );
    await expect(sidebar).toHaveAttribute(
      'data-shell-section-label',
      'Workspace',
    );
    await expect(sidebar.getByRole('link', { name: 'Inbox' })).toHaveAttribute(
      'href',
      /\/workspace\/inbox$/,
    );
    await expect(sidebar.getByRole('link', { name: 'Tasks' })).toHaveAttribute(
      'href',
      /\/workspace\/tasks$/,
    );
  });

  test('studio storyboard shows the prompt beside the saved runs and offers the production modes', async ({
    authenticatedPage,
  }) => {
    const studioPage = new StudioPage(authenticatedPage);

    await studioPage.gotoSurface('storyboard');

    await expect(authenticatedPage).toHaveURL(/\/storyboard/);
    // Storyboard is its own app: no Studio parent in the breadcrumb (#5502).
    await expect(pageIdentity(authenticatedPage, 'Storyboard')).toBeVisible();
    await expect(
      authenticatedPage
        .getByRole('navigation', { name: 'Breadcrumb' })
        .filter({ hasText: 'Studio' }),
    ).toHaveCount(0);
    await expect(
      authenticatedPage.getByRole('heading', { name: 'Start a storyboard' }),
    ).toBeVisible();
    await authenticatedPage
      .getByRole('combobox', { name: 'Storyboard source' })
      .click();
    await expect(
      authenticatedPage.getByRole('option', { name: 'From a brief' }),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByRole('option', { name: 'Remix a video' }),
    ).toBeVisible();
  });

  test('post detail keeps failed publishing state visible and reviewable', async ({
    authenticatedPage,
  }) => {
    const postsPage = new PostsPage(authenticatedPage);

    await mockPostDetail(authenticatedPage, failedPost);
    await postsPage.gotoPostDetail(String(failedPost.id));

    await expect(authenticatedPage).toHaveURL(
      /\/publishing\/posts\/post-core-loop-failed/,
    );
    // The post route renders the artifact editor shell, not the retired
    // read-only detail panel: the failed state is the status badge beside the
    // title plus the "Needs you" row, and an existing schedule stays editable
    // in the inspector's Schedule tab (#6807).
    await expect(authenticatedPage.getByTestId('page-header-title')).toHaveText(
      'Failed Publish Draft',
    );
    await expect(
      authenticatedPage.getByText('failed', { exact: true }).first(),
    ).toBeVisible();
    const failedAlert = authenticatedPage.getByTestId(
      'post-needs-you-row-failed',
    );
    await expect(
      failedAlert.getByText('This post failed to publish.', { exact: true }),
    ).toBeVisible();
    // A publish failure is the shared destructive alert, never a neutral row.
    await expect(failedAlert).toHaveAttribute('role', 'alert');
    await expect(failedAlert).toHaveClass(/text-destructive/);
    await authenticatedPage.getByRole('tab', { name: 'Schedule' }).click();
    const whenDock = authenticatedPage.getByTestId('post-when-dock');
    await expect(whenDock.getByRole('heading', { name: 'When' })).toBeVisible();
    await expect(
      whenDock.getByRole('radio', {
        checked: true,
        exact: true,
        name: 'Schedule',
      }),
    ).toBeVisible();
    await expect(whenDock.getByRole('button', { name: 'Date' })).toBeVisible();
  });

  test('review, calendar, and analytics routes render the core loop surfaces', async ({
    authenticatedPage,
  }) => {
    const postsPage = new PostsPage(authenticatedPage);
    const calendarPage = new CalendarPage(authenticatedPage);
    const analyticsPage = new AnalyticsPage(authenticatedPage);

    await mockReviewQueue(authenticatedPage, {
      postId: String(contentLoopPost.id),
    });
    await postsPage.gotoReview();
    // The review queue is batch-scoped: the Batch facet of the one Filters
    // menu is the surface's stable landmark (the old "Batch <id>" heading was
    // retired in #2572).
    await filtersTrigger(authenticatedPage.getByRole('main')).click();
    await expect(
      authenticatedPage.getByRole('menuitem', { name: /^Batch/ }),
    ).toBeVisible();
    await authenticatedPage.keyboard.press('Escape');

    await mockCalendarPosts(authenticatedPage, [contentLoopPost]);
    await postsPage.gotoCalendar();
    // The calendar has its own route (`/publishing/calendar`). Its page header
    // names it, so assert that alongside the canonical URL and the calendar grid.
    await calendarPage.assertPostsTabActive();
    await expect(pageIdentity(authenticatedPage, 'Calendar')).toBeVisible();
    await calendarPage.assertCalendarVisible();

    await analyticsPage.goto();
    await expect(analyticsPage.mainContent).toBeVisible();
    await expect(
      authenticatedPage.getByRole('group', { name: 'Reporting filters' }),
    ).toBeVisible();
    // First-run orgs with no accounts render the empty overview
    // instead of KPI/leaderboard chrome (QA 2026-09-09).
    await expect(
      authenticatedPage.getByRole('heading', {
        name: /^(Top posts|Connect accounts to see analytics)$/,
      }),
    ).toBeVisible();

    await mockPostDetail(authenticatedPage, contentLoopPost);
    await authenticatedPage.goto(
      `/analytics/posts?postId=${String(contentLoopPost.id)}`,
    );
    await expect(authenticatedPage).toHaveURL(
      new RegExp(`analytics/posts\\?postId=${String(contentLoopPost.id)}`),
    );
    // The selected post opens in the side panel, with a link to its editor.
    // Closing any of its tabs closes the post.
    const postDetail = authenticatedPage.getByTestId('post-detail-panel');
    await expect(postDetail).toBeVisible();
    await expect(
      authenticatedPage.getByRole('button', { name: 'Close Core Loop Draft' }),
    ).toBeVisible();
    await expect(
      postDetail.getByRole('link', { name: 'Open editor' }),
    ).toBeVisible();

    // The post's views are tabs of the side panel; its preview belongs to Post.
    const sections = authenticatedPage.getByRole('complementary', {
      name: 'Side Panel',
    });
    const publish = sections.getByRole('tab', { exact: true, name: 'Post' });
    const preview = postDetail
      .getByText('Draft a publishable post from this winning concept.')
      .first();
    await expect(publish).toHaveAttribute('aria-selected', 'true');
    await expect(postDetail.getByTestId('post-when-dock')).toHaveCount(0);
    await expect(preview).toBeVisible();

    await sections.getByRole('tab', { name: 'Schedule' }).click();
    await expect(postDetail.getByTestId('post-when-dock')).toBeVisible();
    await expect(preview).toBeHidden();

    await sections.getByRole('tab', { name: 'Checks' }).click();
    await expect(
      postDetail.getByRole('region', { name: 'Quality' }),
    ).toBeVisible();
    await expect(postDetail.getByTestId('post-when-dock')).toBeHidden();
    await expect(preview).toBeHidden();

    // No measured history on the account, so no typical views are offered.
    await expect(
      sections.getByRole('tab', { name: 'Typical views' }),
    ).toHaveCount(0);

    await publish.click();
    await expect(preview).toBeVisible();
  });
});
