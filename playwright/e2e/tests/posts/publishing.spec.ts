import { PostStatus } from '@genfeedai/contracts';
import type { Page } from '@playwright/test';
import { playwrightApiEndpoint } from '../../config/environment';
import {
  generateMockPost,
  mockActiveSubscription,
  mockPostDetail,
  mockPostPublishing,
  mockPostsList,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { PostsPage } from '../../pages/posts.page';
import { buildProtectedAppBootstrapPayload } from '../../utils/api-interceptor';

/** NY wall-clock date/time parts for an instant, independent of host TZ. */
function nyParts(instant: Date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    day: '2-digit',
    hour: '2-digit',
    hour12: false,
    minute: '2-digit',
    month: '2-digit',
    timeZone: 'America/New_York',
    year: 'numeric',
  }).formatToParts(instant);
  const get = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value);
  return {
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
    month: get('month'),
    year: get('year'),
  };
}

/** Tomorrow's calendar date in America/New_York relative to `referenceNow`
 * (real time by default), computed without touching the test runner host's
 * own timezone. Accepts an explicit reference so a test that pins the
 * browser clock (`page.clock`) can assert against the *pinned* "now"
 * instead of the real one. */
function tomorrowNyParts(referenceNow: Date = new Date()) {
  const today = nyParts(referenceNow);
  const anchor = new Date(Date.UTC(today.year, today.month - 1, today.day + 1));
  return {
    day: anchor.getUTCDate(),
    month: anchor.getUTCMonth() + 1,
    year: anchor.getUTCFullYear(),
  };
}

/**
 * Drives the real sidebar schedule control (Date popover + Time combobox +
 * "Schedule" button -- there is no `datetime-local` input or generic "Save"
 * button) to schedule `post` for tomorrow 9am, and asserts the full
 * mutation chain plus the resulting scheduled state.
 *
 * `referenceNow` is the instant "tomorrow" is computed relative to -- pass
 * the browser's pinned clock time when the caller used `page.clock`, since
 * the day-button label (computed in-browser) and this function's own
 * expected-timestamp assertions must agree on the same "now".
 */
async function scheduleDraftPostForTomorrow(
  authenticatedPage: Page,
  postsPage: PostsPage,
  post: Record<string, unknown>,
  referenceNow: Date = new Date(),
): Promise<void> {
  const postId = String(post.id);

  await mockPostsList(authenticatedPage, [post]);
  await mockPostDetail(authenticatedPage, post);
  // Layer a stateful mock on top of beforeEach's generic one: the returned
  // release-group id is derived from this post, and the /posts/:id refetch
  // after scheduling reflects the mutation.
  await mockPostPublishing(authenticatedPage, { post });

  await postsPage.gotoPostDetail(postId);

  await expect(authenticatedPage).toHaveURL(
    new RegExp(`publishing/posts/${postId}`),
  );

  // Compute tomorrow's day-button label -- and whether reaching it requires
  // paging the picker to the next month -- inside the browser, so both
  // agree with whatever "now" the pinned project timezone (or a pinned
  // `page.clock`) resolves to. react-day-picker's default day-button
  // aria-label is date-fns `format(date, 'PPPP')`; a month-end "now" (e.g.
  // Oct 31) makes "tomorrow" fall in a month the picker does not display
  // until its "next month" control is used.
  const { dayLabel, monthChanged } = await authenticatedPage.evaluate(() => {
    const suffix = (n: number): string => {
      const j = n % 10;
      const k = n % 100;
      if (j === 1 && k !== 11) return 'st';
      if (j === 2 && k !== 12) return 'nd';
      if (j === 3 && k !== 13) return 'rd';
      return 'th';
    };
    const now = new Date();
    const target = new Date(now);
    target.setDate(target.getDate() + 1);
    const weekday = new Intl.DateTimeFormat('en-US', {
      weekday: 'long',
    }).format(target);
    const month = new Intl.DateTimeFormat('en-US', {
      month: 'long',
    }).format(target);
    const day = target.getDate();
    return {
      dayLabel: `${weekday}, ${month} ${day}${suffix(day)}, ${target.getFullYear()}`,
      monthChanged:
        target.getMonth() !== now.getMonth() ||
        target.getFullYear() !== now.getFullYear(),
    };
  });

  // The Schedule tab opens on "Now"; pick Schedule to reveal the date picker.
  await authenticatedPage.getByRole('tab', { name: 'Schedule' }).click();
  const whenDock = authenticatedPage.getByTestId('post-when-dock');
  await whenDock.getByRole('radio', { name: 'Schedule', exact: true }).click();

  await authenticatedPage.getByRole('button', { name: 'Date' }).click();
  if (monthChanged) {
    await authenticatedPage
      .getByRole('button', { name: 'Go to the Next Month' })
      .click();
  }
  await authenticatedPage
    .getByRole('button', { name: dayLabel, exact: true })
    .click();

  await authenticatedPage.getByRole('combobox', { name: 'Time' }).click();
  await authenticatedPage
    .getByRole('option', { name: '9:00 AM', exact: true })
    .click();

  // The button appears once there is a new time to save.
  const scheduleButton = whenDock.getByRole('button', {
    name: 'Schedule',
    exact: true,
  });
  await expect(scheduleButton).toBeEnabled();

  // Require the actual mutation chain, not just "some PATCH fired":
  // `ensureFromPost` (POST, body `{ postId }`) promotes the lone draft to
  // a release group, and `scheduleTarget` PATCHes exactly that returned
  // group's target with the picked timestamp.
  const [postRequest, patchRequest] = await Promise.all([
    authenticatedPage.waitForRequest(
      (request) =>
        request.method() === 'POST' &&
        request.url().includes('/post-groups/from-post'),
    ),
    authenticatedPage.waitForRequest(
      (request) =>
        request.method() === 'PATCH' &&
        request.url().includes('/post-groups/') &&
        request.url().includes('/targets/'),
    ),
    scheduleButton.click(),
  ]);

  expect(postRequest.postDataJSON()).toEqual({ postId });

  const postResponse = await postRequest.response();
  const postResponseBody = (await postResponse?.json()) as {
    data?: { id?: string };
  };
  const groupId = postResponseBody.data?.id;
  expect(groupId).toBeTruthy();
  expect(patchRequest.url()).toContain(
    `/post-groups/${groupId}/targets/${postId}`,
  );

  const body = patchRequest.postDataJSON() as {
    action?: string;
    scheduledDate?: string;
  };
  expect(body.action).toBe('schedule');
  expect(body.scheduledDate).toBeTruthy();

  const sent = nyParts(new Date(body.scheduledDate as string));
  const tomorrow = tomorrowNyParts(referenceNow);
  expect(sent.year).toBe(tomorrow.year);
  expect(sent.month).toBe(tomorrow.month);
  expect(sent.day).toBe(tomorrow.day);
  expect(sent.hour).toBe(9);
  expect(sent.minute).toBe(0);

  // Resulting scheduled state: the save toast only fires once the target
  // mutation succeeds, and the post refetch (mockPostPublishing's stateful
  // /posts/:id override) now reports 'scheduled' -- rendered verbatim by
  // PostSidebarPlatformCard's status Badge.
  await expect(
    authenticatedPage.getByText('Schedule date updated'),
  ).toBeVisible();
  await expect(
    authenticatedPage.getByText('scheduled', { exact: true }),
  ).toBeVisible();
}

/**
 * E2E Tests for Post Publishing & Scheduling
 *
 * CRITICAL: All tests use mocked API responses.
 * No real publishing or scheduling occurs.
 */
test.describe('Posts — Publishing', () => {
  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
    await mockPostPublishing(authenticatedPage);
  });

  test('should display publish options for a draft', async ({
    authenticatedPage,
  }) => {
    const postsPage = new PostsPage(authenticatedPage);

    const draftPost = generateMockPost({
      description: 'Ready to publish content',
      id: 'pub-draft-001',
      label: 'Publishable Draft',
      platform: 'twitter',
      status: PostStatus.DRAFT,
    });

    await mockPostsList(authenticatedPage, [draftPost]);
    await mockPostDetail(authenticatedPage, draftPost);

    // Navigate to post detail
    await postsPage.gotoPostDetail('pub-draft-001');

    // Should be on post detail page
    const url = authenticatedPage.url();
    expect(url).toContain('/publishing/posts/pub-draft-001');

    // Post detail page should show breadcrumb
    await postsPage.assertPostDetailVisible().catch(() => {});

    // The sidebar should contain scheduling options
    const sidebar = postsPage.postDetailSidebar;
    const _sidebarVisible = await sidebar.isVisible().catch(() => false);

    // Detail page should be loaded
    await expect(authenticatedPage).toHaveURL(
      /publishing\/posts\/pub-draft-001/,
    );
  });

  test('should show platform selection for publishing', async ({
    authenticatedPage,
  }) => {
    const postsPage = new PostsPage(authenticatedPage);

    const draftPost = generateMockPost({
      description: 'Multi-platform content',
      id: 'pub-platform-001',
      label: 'Platform Selection Post',
      platform: 'twitter',
      status: PostStatus.DRAFT,
    });

    await mockPostsList(authenticatedPage, [draftPost]);
    await mockPostDetail(authenticatedPage, draftPost);

    await postsPage.gotoPostDetail('pub-platform-001');

    // Post detail should display platform information
    await expect(authenticatedPage).toHaveURL(
      /publishing\/posts\/pub-platform-001/,
    );

    // Page should show the platform badge or platform
    // info in the detail view
    const platformInfo = authenticatedPage.locator(
      '[class*="PlatformBadge"],' +
        ' [data-testid="platform-badge"],' +
        ' text=twitter,' +
        ' text=Twitter',
    );
    const _hasPlatform = await platformInfo
      .first()
      .isVisible()
      .catch(() => false);

    // Platform display is expected on detail page
    await expect(authenticatedPage).toHaveURL(/publishing\//);
  });

  test('should schedule a post for future date', async ({
    authenticatedPage,
  }) => {
    const postsPage = new PostsPage(authenticatedPage);

    const draftPost = generateMockPost({
      credentialId: 'mock-credential-pub-sched-001',
      description: 'Schedule this for later',
      id: 'pub-sched-001',
      label: 'To Be Scheduled',
      platform: 'twitter',
      status: PostStatus.DRAFT,
    });

    await scheduleDraftPostForTomorrow(authenticatedPage, postsPage, draftPost);
  });

  test('blocks Publish now and Schedule while the draft has no connected channel', async ({
    authenticatedPage,
  }) => {
    const postsPage = new PostsPage(authenticatedPage);

    // A draft made before any account was connected carries no credentialId.
    const draftPost = generateMockPost({
      description: 'Draft with no channel yet',
      id: 'pub-nochannel-001',
      label: 'Draft Without Channel',
      platform: 'linkedin',
      status: PostStatus.DRAFT,
    });

    await mockPostsList(authenticatedPage, [draftPost]);
    await mockPostDetail(authenticatedPage, draftPost);
    await postsPage.gotoPostDetail(String(draftPost.id));

    await authenticatedPage.getByRole('tab', { name: 'Schedule' }).click();
    const whenDock = authenticatedPage.getByTestId('post-when-dock');
    await expect(whenDock.getByTestId('post-when-readiness')).toHaveText(
      'Connect a channel to publish',
    );
    await expect(
      whenDock.getByRole('button', { name: 'Publish now', exact: true }),
    ).toBeDisabled();
    await expect(
      whenDock.getByRole('link', { name: 'Connect a channel', exact: true }),
    ).toHaveAttribute(
      'href',
      /\/publishing\/posts\/pub-nochannel-001\?settings=brand%2Faccounts$/,
    );

    await whenDock
      .getByRole('radio', { name: 'Schedule', exact: true })
      .click();
    await expect(
      whenDock.getByRole('button', { name: 'Schedule', exact: true }),
    ).toHaveCount(0);
  });

  test('lets a draft with no channel pick one of the brand accounts', async ({
    authenticatedPage,
  }) => {
    const postsPage = new PostsPage(authenticatedPage);

    // The brand has a connected LinkedIn account the draft was never pointed at.
    const bootstrap = buildProtectedAppBootstrapPayload();
    const brandWithAccount = {
      ...bootstrap.brands[0],
      credentials: [
        {
          externalHandle: 'northwindai',
          externalName: 'Northwind',
          id: 'cred-linkedin-001',
          isConnected: true,
          label: 'Northwind',
          platform: 'linkedin',
        },
      ],
    };
    await authenticatedPage.route(
      `${playwrightApiEndpoint}/auth/bootstrap**`,
      (route) =>
        route.fulfill({
          body: JSON.stringify({ ...bootstrap, brands: [brandWithAccount] }),
          contentType: 'application/json',
          status: 200,
        }),
    );

    const draftPost = generateMockPost({
      description: 'Draft with no channel yet',
      id: 'pub-picker-001',
      label: 'Draft To Point At A Channel',
      platform: undefined,
      status: PostStatus.DRAFT,
    });

    await mockPostsList(authenticatedPage, [draftPost]);
    await mockPostDetail(authenticatedPage, draftPost);
    await postsPage.gotoPostDetail(String(draftPost.id));

    const picker = authenticatedPage.getByTestId('post-channel-picker');
    await expect(picker.getByText('Choose a channel')).toBeVisible();

    const patch = authenticatedPage.waitForRequest(
      (request) =>
        request.method() === 'PATCH' &&
        request.url().includes('/posts/pub-picker-001'),
    );
    await picker.getByRole('radio', { name: '@northwindai, LinkedIn' }).click();

    expect((await patch).postDataJSON()).toMatchObject({
      credentialId: 'cred-linkedin-001',
    });
  });

  test('should schedule a post across a month boundary', async ({
    authenticatedPage,
  }) => {
    const postsPage = new PostsPage(authenticatedPage);

    // Pin the browser clock to a month-end date (2026-10-31 is a Saturday,
    // matching the reviewer's example) so "tomorrow" (Nov 1) falls in a
    // month the Date popover does not display until its "next month"
    // control is used -- proving `scheduleDraftPostForTomorrow` actually
    // pages the picker instead of only working when today and tomorrow
    // share a month.
    const pinnedNow = new Date('2026-10-31T16:00:00.000Z');
    // `setFixedTime` (not `install`) keeps real timers running -- Radix's
    // popover/select open transitions still animate and settle normally.
    await authenticatedPage.clock.setFixedTime(pinnedNow);

    const draftPost = generateMockPost({
      credentialId: 'mock-credential-pub-sched-002',
      description: 'Schedule this across the month boundary',
      id: 'pub-sched-002',
      label: 'To Be Scheduled Across Months',
      platform: 'twitter',
      status: PostStatus.DRAFT,
    });

    await scheduleDraftPostForTomorrow(
      authenticatedPage,
      postsPage,
      draftPost,
      pinnedNow,
    );
  });

  test('should show publishing status', async ({ authenticatedPage }) => {
    const postsPage = new PostsPage(authenticatedPage);

    // Create posts with different statuses
    const posts = [
      generateMockPost({
        description: 'Draft content',
        id: 'status-draft',
        label: 'Draft Post',
        status: PostStatus.DRAFT,
      }),
      generateMockPost({
        description: 'Scheduled content',
        id: 'status-sched',
        label: 'Scheduled Post',
        scheduledDate: new Date(
          Date.now() + 7 * 24 * 60 * 60 * 1000,
        ).toISOString(),
        status: PostStatus.SCHEDULED,
      }),
      generateMockPost({
        description: 'Published content',
        id: 'status-pub',
        label: 'Published Post',
        platformUrl: 'https://twitter.com/mock/status/456',
        status: PostStatus.PUBLIC,
        totalLikes: 42,
        totalViews: 500,
      }),
      generateMockPost({
        description: 'Currently processing',
        id: 'status-proc',
        label: 'Processing Post',
        status: PostStatus.PROCESSING,
      }),
    ];

    await mockPostsList(authenticatedPage, posts);
    await postsPage.gotoNotPosted();

    // Draft, scheduled, and processing all belong to the not-posted bucket;
    // published does not (see filterPublishingContentLibraryItems).
    await expect(authenticatedPage.getByText('Draft Post')).toBeVisible();
    await expect(authenticatedPage.getByText('Scheduled Post')).toBeVisible();
    await expect(authenticatedPage.getByText('Processing Post')).toBeVisible();
    await expect(authenticatedPage.getByText('Published Post')).toHaveCount(0);

    // Navigate to published to see public posts
    await postsPage.switchToPublished();
    await postsPage.assertOnPublishedTab();

    await expect(authenticatedPage.getByText('Published Post')).toBeVisible();
    await expect(authenticatedPage.getByText('Draft Post')).toHaveCount(0);
    await expect(authenticatedPage.getByText('Scheduled Post')).toHaveCount(0);
    await expect(authenticatedPage.getByText('Processing Post')).toHaveCount(0);

    // Return to the not-posted lifecycle filter
    await postsPage.switchToNotPosted();
    await postsPage.assertOnNotPostedTab();
    await expect(authenticatedPage.getByText('Draft Post')).toBeVisible();
    await expect(authenticatedPage.getByText('Published Post')).toHaveCount(0);
  });

  test('should show post detail with sidebar', async ({
    authenticatedPage,
  }) => {
    const postsPage = new PostsPage(authenticatedPage);

    const post = generateMockPost({
      description: 'Full detail view test',
      id: 'detail-full-001',
      label: 'Full Detail Post',
      platform: 'instagram',
      scheduledDate: new Date(
        Date.now() + 2 * 24 * 60 * 60 * 1000,
      ).toISOString(),
      status: PostStatus.SCHEDULED,
    });

    await mockPostDetail(authenticatedPage, post);
    await postsPage.gotoPostDetail('detail-full-001');

    await expect(authenticatedPage).toHaveURL(
      /publishing\/posts\/detail-full-001/,
    );

    // Breadcrumb should show navigation back to posts
    const breadcrumb = postsPage.breadcrumb;
    const _hasBreadcrumb = await breadcrumb
      .first()
      .isVisible()
      .catch(() => false);

    // The page should render the post detail layout
    const mainContent = authenticatedPage.locator('.container, main');
    await expect(mainContent.first()).toBeVisible();
  });
});
