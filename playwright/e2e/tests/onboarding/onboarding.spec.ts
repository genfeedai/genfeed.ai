import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { expect, test } from '../../fixtures/onboarding.fixture';
import { setupOnboardingFirstDraftsMocks } from '../../utils/onboarding-first-drafts-mocks';
import { setupOnboardingInterviewMocks } from '../../utils/onboarding-interview-mocks';

test.describe('Output-first onboarding', () => {
  test.setTimeout(120_000);
  test('confirms the brand link, previews content and restores without generating again', async ({
    onboardingPage: page,
  }) => {
    const { draftRequests } = await setupOnboardingFirstDraftsMocks(page);
    await page.reload();
    await expect(
      page.getByRole('textbox', { name: 'Website or social profile' }),
    ).toBeVisible();
    expect(draftRequests).toHaveLength(0);
    await page.getByRole('button', { name: 'Build my campaign' }).click();
    for (const platform of ['twitter', 'instagram', 'linkedin'])
      await expect(page.getByText(`Round 1 ${platform} draft`)).toBeVisible();
    await expect(page.getByTestId('preview-account-header')).toHaveCount(3);
    await expect(
      page.getByRole('button', { name: 'Your first posts' }),
    ).toHaveAttribute('aria-current', 'step');
    await expect(page.getByRole('button', { name: /edit/i })).toHaveCount(0);
    await page.reload();
    await expect(page.getByText('Round 1 twitter draft')).toBeVisible();
    expect(draftRequests).toHaveLength(1);
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    for (const platform of ['instagram', 'tiktok', 'twitter', 'linkedin'])
      await expect(page.getByTestId(`connect-row-${platform}`)).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Connect your channels' }),
    ).toHaveAttribute('aria-current', 'step');
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(page.getByText('Round 1 twitter draft')).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Your first posts' }),
    ).toHaveAttribute('aria-current', 'step');
    expect(draftRequests).toHaveLength(1);
  });

  test('opens the Connect account dialog before the scan', async ({
    onboardingPage: page,
  }) => {
    const { draftRequests } = await setupOnboardingFirstDraftsMocks(page);
    await page.reload();
    await page.getByRole('button', { name: 'Connect your accounts' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await page.route('https://mock-oauth.example.com/**', (route) =>
      route.fulfill({ body: '<html></html>', contentType: 'text/html' }),
    );
    const connectRequest = page.waitForRequest(
      (request) =>
        request.method() === 'POST' &&
        request.url().includes('/services/twitter/connect'),
    );
    await dialog.getByRole('button', { name: /^X\b/ }).click();
    expect((await connectRequest).postDataJSON()).toMatchObject({
      brandId: expect.any(String),
    });
    expect(draftRequests).toHaveLength(0);
  });

  test('finishes from the channels onto the reviewed drafts', async ({
    onboardingPage: page,
  }) => {
    await setupOnboardingFirstDraftsMocks(page);
    await page.reload();
    await page.getByRole('button', { name: 'Build my campaign' }).click();
    await expect(page.getByText('Round 1 twitter draft')).toBeVisible();
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(page.getByTestId('connect-row-twitter')).toBeVisible();
    await page.getByRole('button', { name: 'Finish', exact: true }).click();
    await expect(page).toHaveURL(
      /\/test-org\/brand-1\/publishing\/posts\?status=draft$/,
    );
  });

  test('comes back to the step it was left on', async ({
    onboardingPage: page,
  }) => {
    const { draftRequests } = await setupOnboardingFirstDraftsMocks(page);
    await page.reload();
    await page.getByRole('button', { name: 'Build my campaign' }).click();
    await expect(page.getByText('Round 1 twitter draft')).toBeVisible();
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(page.getByTestId('connect-row-twitter')).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('connect-row-twitter')).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Connect your channels' }),
    ).toHaveAttribute('aria-current', 'step');
    expect(draftRequests).toHaveLength(1);
  });

  test('falls back to brand context when a public profile is blocked', async ({
    personalEmailOnboardingPage: page,
  }) => {
    await setupOnboardingFirstDraftsMocks(page, { isScanFailing: true });
    await page.getByRole('textbox').fill('https://instagram.com/brand');
    await page.getByRole('button', { name: 'Build my campaign' }).click();
    await expect(
      page.getByText("We couldn't read that link", { exact: false }),
    ).toBeVisible();
    await page
      .getByPlaceholder('Founders who ship fast')
      .fill('Indie founders');
    await page.getByRole('button', { name: 'Redo Posts' }).click();
    await expect(page.getByText('Round 1 twitter draft')).toBeVisible();
  });

  test('sits the rail under the top bar and sizes its icons like the app', async ({
    onboardingPage: page,
  }) => {
    await setupOnboardingFirstDraftsMocks(page);
    await page.reload();
    const rail = page.getByTestId('onboarding-rail');
    await expect(rail).toBeVisible();
    // The app's top bar is 48px and the rail starts beneath it.
    const railBox = await rail.boundingBox();
    expect(railBox?.y).toBe(48);
    // Rail icons are 32px with a 4px gap, the shell's one size and gap.
    const first = await rail
      .getByTestId(/^app-rail-item-/)
      .first()
      .boundingBox();
    const second = await rail
      .getByTestId(/^app-rail-item-/)
      .nth(1)
      .boundingBox();
    expect(first?.width).toBe(32);
    expect((second?.y ?? 0) - ((first?.y ?? 0) + 32)).toBe(4);
  });

  test('opens the account menu on the rail and offers Sign out', async ({
    onboardingPage: page,
  }) => {
    await page
      .getByTestId('onboarding-rail')
      .getByRole('button', { name: 'Open account menu' })
      .click();
    await expect(
      page.getByRole('menuitem', { name: 'Sign out' }),
    ).toBeVisible();
    await expect(page.getByText('Onboarding Error')).toHaveCount(0);
  });

  test('keeps the impersonation banner and its Exit on the onboarding pages', async ({
    impersonatedOnboardingPage: page,
  }) => {
    const banner = page.getByTestId('impersonation-banner');
    await expect(banner).toContainText('Viewing as');
    const stopRequest = page.waitForRequest((request) =>
      request.url().includes('/admin/stop-impersonating'),
    );
    await banner.getByRole('button', { name: 'Exit' }).click();
    expect((await stopRequest).method()).toBe('POST');
  });

  test('asks before skipping and can stay in onboarding', async ({
    personalEmailOnboardingPage: page,
  }) => {
    await page
      .getByRole('button', { name: 'Skip onboarding', exact: true })
      .click();
    await expect(page.getByRole('dialog')).toContainText('better content');
    await page.getByRole('button', { name: 'Keep reviewing' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('textbox')).toBeVisible();
  });

  test('accepts brand context without a website', async ({
    personalEmailOnboardingPage: page,
  }) => {
    const { draftRequests } = await setupOnboardingFirstDraftsMocks(page);
    const { answerRequests } = await setupOnboardingInterviewMocks(page);
    await page.reload();
    await page
      .getByRole('button', { name: 'Tell us about your brand' })
      .click();
    await page.getByRole('button', { name: 'Start brand interview' }).click();
    await expect(page.getByRole('textbox')).toHaveCount(0);
    for (const answer of [
      'A software product',
      'Solo founders',
      'Friendly',
      'Find customers',
      'Three times a week',
    ]) {
      await page.getByRole('button', { name: answer, exact: true }).click();
    }
    await expect(page.getByText('Round 1 twitter draft')).toBeVisible();
    expect(answerRequests.map(({ fieldKey }) => fieldKey)).toEqual([
      'description',
      'audience',
      'tone',
      'goals',
      'frequency',
    ]);
    expect(draftRequests).toHaveLength(1);
  });

  test('asks for a real web address instead of scanning a typo', async ({
    personalEmailOnboardingPage: page,
  }) => {
    const { draftRequests } = await setupOnboardingFirstDraftsMocks(page);
    await page.getByRole('textbox').fill('na');
    await page.getByRole('button', { name: 'Build my campaign' }).click();
    await expect(
      page.getByText('doesn’t look like a web address', { exact: false }),
    ).toBeVisible();
    expect(draftRequests).toHaveLength(0);
  });

  test('keeps the onboarding entry route', async ({ onboardingPage: page }) => {
    await page.goto(APP_ROUTES.ONBOARDING.ROOT);
    await expect(page).toHaveURL(new RegExp(`${APP_ROUTES.ONBOARDING.BRAND}$`));
  });

  // The proxy sends no API request before a scoped page, so the redirect for a
  // user who has not finished onboarding comes from the page's own guard.
  test('sends an incomplete user from a scoped deep link to onboarding', async ({
    onboardingPage: page,
  }) => {
    await page.goto('/test-org/brand-1/publishing/posts');
    await expect(page).toHaveURL(new RegExp(`${APP_ROUTES.ONBOARDING.BRAND}$`));
  });
});
