import { APP_ROUTES } from '@genfeedai/contracts/constants';
import {
  generateMockPost,
  mockActiveSubscription,
  mockBrandWithAccount,
  mockPostDetail,
  mockPostsList,
  mockReviewQueue,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import {
  isPlaywrightAuthBypassed,
  PLAYWRIGHT_AUTH_BYPASS_SKIP,
} from '../../utils/playwright-auth-bypass';
import { assertNoErrorBoundaryFallback } from '../../utils/route-assertions';

/**
 * E2E Tests for Posts Sub-Routes (Content Types)
 *
 * Covers: /publishing/approvals
 *
 * CRITICAL: All tests use mocked API responses.
 * No real backend calls occur.
 */
test.describe('Posts — Content Types', () => {
  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
    await mockPostsList(authenticatedPage);
  });

  test('approvals view shows the review queue', async ({
    authenticatedPage,
  }) => {
    await mockBrandWithAccount(authenticatedPage, 'twitter');
    await mockReviewQueue(authenticatedPage);
    // The preview shows the post's own text once the post has loaded.
    await mockPostDetail(
      authenticatedPage,
      generateMockPost({
        description: 'Turn the winning clip into a reviewable draft.',
        id: 'post-review-001',
      }),
    );

    await authenticatedPage.goto(APP_ROUTES.PUBLISHING.APPROVALS);

    await expect(authenticatedPage).toHaveURL(/publishing\/approvals/);
    // The first waiting draft opens in full, with its decision under it.
    await expect(
      authenticatedPage
        .getByTestId('preview-card')
        .getByText('Turn the winning clip into a reviewable'),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByRole('button', { name: /^Approve for / }),
    ).toBeEnabled();
    await assertNoErrorBoundaryFallback(
      authenticatedPage,
      APP_ROUTES.PUBLISHING.APPROVALS,
    );
  });
});

// Outside the authenticated describe: its beforeEach shares the page with
// `unauthenticatedPage`, and the skip must run before any fixture sets up.
test.describe('Posts — Content Types (unauthenticated)', () => {
  test.skip(isPlaywrightAuthBypassed(), PLAYWRIGHT_AUTH_BYPASS_SKIP);

  test('unauthenticated user is redirected from posts routes', async ({
    unauthenticatedPage,
  }) => {
    await unauthenticatedPage.goto(APP_ROUTES.PUBLISHING.ROOT);

    // Should redirect to login
    await unauthenticatedPage.waitForURL(/\/sign-in|\/login/, {
      timeout: 15000,
    });
    expect(unauthenticatedPage.url()).toMatch(/\/sign-in|\/login/);
    await assertNoErrorBoundaryFallback(
      unauthenticatedPage,
      APP_ROUTES.PUBLISHING.ROOT,
    );
  });
});
