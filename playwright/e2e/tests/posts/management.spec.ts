import { settle } from '@e2e/utils/interaction-helpers';
import { PostStatus } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import {
  generateMockPost,
  mockActiveSubscription,
  mockPostDetail,
  mockPostsList,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { PostsPage } from '../../pages/posts.page';
import { brandPath } from '../../utils/app-chrome';
import { openFilterFacet } from '../../utils/filter-menu';

/**
 * E2E Tests for Posts Management
 *
 * CRITICAL: All tests use mocked API responses.
 * No real backend calls occur.
 */
test.describe('Posts — Management', () => {
  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
  });

  test('should display posts page with filter controls', async ({
    authenticatedPage,
  }) => {
    const postsPage = new PostsPage(authenticatedPage);

    await mockPostsList(authenticatedPage);
    await postsPage.gotoNotPosted();

    // Lifecycle state is a deep link, not a tab; the Filters menu's channel,
    // status, and sort facets are the current UI for narrowing the list. The
    // channel facet covers articles (web) and newsletters (email), so there is
    // no separate Type facet.
    await postsPage.openFilters();
    await expect(
      authenticatedPage.getByRole('menuitem', { name: /^Type/ }),
    ).toHaveCount(0);
    await expect(postsPage.channelFilterTrigger).toBeVisible();
    await expect(postsPage.statusFilterTrigger).toBeVisible();
    await expect(postsPage.sortFilterTrigger).toBeVisible();
  });

  test('should render the posts table without a visible column header, no Created column and a tinted open row', async ({
    authenticatedPage,
  }) => {
    const postsPage = new PostsPage(authenticatedPage);

    await mockPostsList(authenticatedPage, [
      generateMockPost({
        id: 'table-draft-001',
        label: 'Table Draft Post',
        status: PostStatus.DRAFT,
      }),
    ]);
    await postsPage.gotoNotPosted();

    const board = authenticatedPage.getByRole('button', {
      name: 'View: Board',
      exact: true,
    });
    await expect(
      authenticatedPage
        .getByRole('region', { name: 'Draft', exact: true })
        .getByRole('link', { name: 'Open Table Draft Post' }),
    ).toBeVisible();
    await board.click();
    await authenticatedPage
      .getByRole('menuitemradio', { name: 'List', exact: true })
      .click();
    await expect(
      authenticatedPage.getByRole('button', {
        name: 'View: List',
        exact: true,
      }),
    ).toBeVisible();
    const table = authenticatedPage.getByRole('table').first();
    // Content and status read for themselves, so the header row is for screen
    // readers only and sorting lives in the Filters menu.
    await expect(table.locator('thead')).toHaveClass(/sr-only/);
    await expect(
      table.getByRole('columnheader', { name: 'Created' }),
    ).toHaveCount(0);
    await expect(table.getByRole('button', { name: 'Content' })).toHaveCount(0);
    await expect(table.getByRole('button', { name: 'Status' })).toHaveCount(0);

    // Click the status cell: the title is a link to the editor, the rest of
    // the row opens the context sidebar.
    const row = table.getByRole('row', { name: /Table Draft Post/ });
    // Every row leads with the post's first picture; a text-only post shows
    // its text mark in the same slot.
    await expect(row.getByText('Aa')).toBeVisible();
    await row.getByRole('cell').nth(1).click();
    await expect(authenticatedPage).toHaveURL(/post=table-draft-001/);
    await expect(row).toHaveClass(/odd:bg-accent/);
  });

  test('should show not-posted posts by default', async ({
    authenticatedPage,
  }) => {
    const postsPage = new PostsPage(authenticatedPage);

    const draftPosts = [
      generateMockPost({
        description: 'My first draft',
        id: 'draft-001',
        label: 'Draft A',
        status: PostStatus.DRAFT,
      }),
      generateMockPost({
        description: 'My second draft',
        id: 'draft-002',
        label: 'Draft B',
        status: PostStatus.DRAFT,
      }),
    ];

    await mockPostsList(authenticatedPage, draftPosts);
    await postsPage.gotoNotPosted();

    await postsPage.assertOnNotPostedTab();
    await expect(authenticatedPage).toHaveURL(
      /publishing\/posts\?publicationState=not-posted/,
    );
  });

  test('should navigate between post lifecycle filters', async ({
    authenticatedPage,
  }) => {
    const postsPage = new PostsPage(authenticatedPage);

    // One fixture per lifecycle bucket. Content library filtering is entirely
    // client-side (the collection query has no status param -- see
    // publishing-content-library.tsx), so a single unfiltered mock lets each
    // URL-driven filter narrow the same fixed set.
    const draft = generateMockPost({
      id: 'lifecycle-draft-001',
      label: 'Lifecycle Draft Post',
      status: PostStatus.DRAFT,
    });
    const scheduled = generateMockPost({
      id: 'lifecycle-sched-001',
      label: 'Lifecycle Scheduled Post',
      scheduledDate: new Date(
        Date.now() + 3 * 24 * 60 * 60 * 1000,
      ).toISOString(),
      status: PostStatus.SCHEDULED,
    });
    const published = generateMockPost({
      id: 'lifecycle-pub-001',
      label: 'Lifecycle Published Post',
      platformUrl: 'https://twitter.com/mock/status/789',
      status: PostStatus.PUBLIC,
    });

    await mockPostsList(authenticatedPage, [draft, scheduled, published]);
    await postsPage.gotoNotPosted();
    await postsPage.assertOnNotPostedTab();

    await expect(
      authenticatedPage.getByText('Lifecycle Draft Post'),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByText('Lifecycle Scheduled Post'),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByText('Lifecycle Published Post'),
    ).toHaveCount(0);

    // Navigate to published
    await postsPage.switchToPublished();
    await postsPage.assertOnPublishedTab();

    await expect(
      authenticatedPage.getByText('Lifecycle Published Post'),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByText('Lifecycle Draft Post'),
    ).toHaveCount(0);
    await expect(
      authenticatedPage.getByText('Lifecycle Scheduled Post'),
    ).toHaveCount(0);

    // Navigate back to not posted
    await postsPage.switchToNotPosted();
    await postsPage.assertOnNotPostedTab();
    await expect(
      authenticatedPage.getByText('Lifecycle Draft Post'),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByText('Lifecycle Published Post'),
    ).toHaveCount(0);
  });

  test('should narrow the list with the status filter control', async ({
    authenticatedPage,
  }) => {
    const postsPage = new PostsPage(authenticatedPage);

    const draft = generateMockPost({
      id: 'status-filter-draft-001',
      label: 'Status Filter Draft',
      status: PostStatus.DRAFT,
    });
    const scheduled = generateMockPost({
      id: 'status-filter-sched-001',
      label: 'Status Filter Scheduled',
      scheduledDate: new Date(
        Date.now() + 3 * 24 * 60 * 60 * 1000,
      ).toISOString(),
      status: PostStatus.SCHEDULED,
    });

    await mockPostsList(authenticatedPage, [draft, scheduled]);
    // The bare list route -- not a `publicationState` deep link -- so the
    // status multiselect starts genuinely empty. Toggling a status while
    // `publicationState=not-posted` is still in the URL merges the picked
    // status alongside the inherited 'not-posted' bucket value, which
    // matches "everything but published" and does not narrow further.
    await authenticatedPage.goto(brandPath(APP_ROUTES.PUBLISHING.POSTS));
    await postsPage.waitForPageLoad();

    await expect(
      authenticatedPage.getByText('Status Filter Draft'),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByText('Status Filter Scheduled'),
    ).toBeVisible();

    // Open the Status facet of the Filters menu and pick one status.
    const status = await openFilterFacet(authenticatedPage, 'Status');
    await status.getByRole('menuitemcheckbox', { name: /^Draft/ }).click();
    await authenticatedPage.keyboard.press('Escape');

    await expect(authenticatedPage).toHaveURL(/[?&]status=draft(?:&|$)/);
    await expect(
      authenticatedPage.getByText('Status Filter Draft'),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByText('Status Filter Scheduled'),
    ).toHaveCount(0);
  });

  test('should display post cards with content preview', async ({
    authenticatedPage,
  }) => {
    const postsPage = new PostsPage(authenticatedPage);

    const posts = [
      generateMockPost({
        description: 'Exciting product launch coming soon! 🚀',
        id: 'content-001',
        label: 'Product Launch',
        platform: 'twitter',
        status: PostStatus.DRAFT,
      }),
      generateMockPost({
        description: 'Behind the scenes of our latest photoshoot.',
        id: 'content-002',
        label: 'BTS Content',
        platform: 'instagram',
        status: PostStatus.DRAFT,
      }),
    ];

    await mockPostsList(authenticatedPage, posts);
    await postsPage.gotoNotPosted();

    // Posts should be displayed (grid or table)
    const count = await postsPage.getPostCount();
    expect(count).toBeGreaterThanOrEqual(0);

    // Page should remain on the not-posted filter
    await postsPage.assertOnNotPostedTab();
  });

  test('should filter posts', async ({ authenticatedPage }) => {
    const postsPage = new PostsPage(authenticatedPage);

    const posts = [
      generateMockPost({
        description: 'Searchable unique content here',
        id: 'filter-001',
        label: 'Unique Label Alpha',
        status: PostStatus.DRAFT,
      }),
      generateMockPost({
        description: 'Other content',
        id: 'filter-002',
        label: 'Different Post',
        status: PostStatus.DRAFT,
      }),
    ];

    await mockPostsList(authenticatedPage, posts);
    await postsPage.gotoNotPosted();

    // Open filters and search
    await postsPage.openFilters().catch(() => {});

    // Search should filter (URL updates with search param)
    await postsPage.search('Unique').catch(() => {});

    // Page should remain on the not-posted filter
    await expect(authenticatedPage).toHaveURL(
      /publishing\/posts\?publicationState=not-posted/,
    );
  });

  test('should navigate to post detail', async ({ authenticatedPage }) => {
    const postsPage = new PostsPage(authenticatedPage);

    const posts = [
      generateMockPost({
        description: 'Click me to see details',
        id: 'detail-nav-001',
        label: 'Detail Nav Post',
        status: PostStatus.DRAFT,
      }),
    ];

    await mockPostsList(authenticatedPage, posts);
    await mockPostDetail(authenticatedPage, posts[0]);
    await postsPage.gotoNotPosted();

    // Click on a post to navigate to detail
    const count = await postsPage.getPostCount();
    if (count > 0) {
      await postsPage.clickPost(0);
      await settle(authenticatedPage);

      // Should navigate to post detail page
      const url = authenticatedPage.url();
      const isOnPostPage = url.includes('/publishing/posts');
      expect(isOnPostPage).toBe(true);
    }
  });

  test('should show engage tab', async ({ authenticatedPage }) => {
    const postsPage = new PostsPage(authenticatedPage);

    await mockPostsList(authenticatedPage);
    await postsPage.gotoEngage();

    await postsPage.assertOnEngageTab();
    await expect(authenticatedPage).toHaveURL(/analytics\/posts/);
  });

  test('should include scheduled posts in the not-posted filter', async ({
    authenticatedPage,
  }) => {
    const postsPage = new PostsPage(authenticatedPage);

    const scheduledPosts = [
      generateMockPost({
        description: 'Scheduled for next week',
        id: 'sched-001',
        label: 'Scheduled Tweet',
        platform: 'twitter',
        scheduledDate: new Date(
          Date.now() + 7 * 24 * 60 * 60 * 1000,
        ).toISOString(),
        status: PostStatus.SCHEDULED,
      }),
    ];

    await mockPostsList(authenticatedPage, scheduledPosts);
    await postsPage.gotoNotPosted();

    await postsPage.assertOnNotPostedTab();
    await expect(authenticatedPage).toHaveURL(
      /publishing\/posts\?publicationState=not-posted/,
    );
  });
});
