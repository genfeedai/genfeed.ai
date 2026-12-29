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
    await page.getByTestId('onboarding-start-website').click();
    const composer = page.getByTestId('onboarding-composer');
    await expect(
      composer.getByRole('textbox', { name: 'Website or social profile' }),
    ).toHaveValue('https://genfeed.ai');
    await expect(
      composer.getByTestId('onboarding-brand-submit'),
    ).toHaveAccessibleName('Build my campaign');
    expect(draftRequests).toHaveLength(0);
    await composer.getByTestId('onboarding-brand-submit').click();
    for (const platform of ['twitter', 'instagram', 'linkedin'])
      await expect(page.getByText(`Round 1 ${platform} draft`)).toBeVisible();
    await expect(page.getByTestId('preview-account-header')).toHaveCount(3);
    await expect(
      page.getByRole('button', { name: 'Edit inline', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText('You sell An AI studio for content to Solo founders.'),
    ).toBeVisible();
    await page.reload();
    await expect(page.getByText('Round 1 twitter draft')).toBeVisible();
    expect(draftRequests).toHaveLength(1);
    const continueButton = page.getByRole('button', {
      name: 'Continue',
      exact: true,
    });
    await continueButton.click();
    for (const platform of ['instagram', 'tiktok', 'twitter', 'linkedin'])
      await expect(page.getByTestId(`connect-row-${platform}`)).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'See all channels' }),
    ).toBeVisible();
    await page
      .getByTestId('onboarding-topbar')
      .getByTestId('onboarding-back')
      .click();
    await expect(continueButton).toBeVisible();
    await expect(page.getByTestId('connect-row-twitter')).toHaveCount(0);
    await expect(page.getByText('Round 1 twitter draft')).toBeVisible();
    expect(draftRequests).toHaveLength(1);
  });

  for (const viewport of [
    { height: 900, width: 1440 },
    { height: 844, width: 390 },
  ])
    test(`answers the first question with one tap under a finished post at ${viewport.width}px`, async ({
      personalEmailOnboardingPage: page,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      await expect(
        page.getByRole('figure', { name: 'A post made with Genfeed' }),
      ).toBeVisible();
      // Every answer is in reach without scrolling.
      for (const answer of ['website', 'account', 'none'])
        await expect(
          page.getByTestId(`onboarding-start-${answer}`),
        ).toBeInViewport({ ratio: 1 });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({ path: testInfo.outputPath('question.png') });
      await page.getByTestId('onboarding-start-account').click();
      await expect(
        page.getByTestId('onboarding-start-instagram'),
      ).toContainText('only after you sign in');
      await page.screenshot({ path: testInfo.outputPath('account.png') });
      await page.getByTestId('onboarding-back').click();
      await page.getByTestId('onboarding-start-website').click();
      await expect(
        page.getByRole('textbox', { name: 'Website or social profile' }),
      ).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath('website.png') });
    });

  test('drafts from an X handle alone', async ({
    personalEmailOnboardingPage: page,
  }) => {
    await setupOnboardingFirstDraftsMocks(page);
    await page.getByTestId('onboarding-start-account').click();
    await page.getByRole('textbox', { name: 'Your X handle' }).fill('genfeed');
    const scan = page.waitForRequest('**/v1/onboarding/brands/*/scan');
    await page.getByTestId('onboarding-x-submit').click();
    expect((await scan).postDataJSON()).toMatchObject({
      url: 'https://x.com/genfeed',
    });
    await expect(page.getByText('Round 1 twitter draft')).toBeVisible();
  });

  test('starts the Instagram sign-in for the brand being set up', async ({
    personalEmailOnboardingPage: page,
  }) => {
    const { draftRequests } = await setupOnboardingFirstDraftsMocks(page);
    await page.route('https://mock-oauth.example.com/**', (route) =>
      route.fulfill({ body: '<html></html>', contentType: 'text/html' }),
    );
    await page.getByTestId('onboarding-start-account').click();
    const connectRequest = page.waitForRequest(
      (request) =>
        request.method() === 'POST' &&
        request.url().includes('/services/instagram/connect'),
    );
    await page.getByTestId('onboarding-start-instagram').click();
    expect((await connectRequest).postDataJSON()).toMatchObject({
      brandId: expect.any(String),
    });
    expect(draftRequests).toHaveLength(0);
  });

  test('finishes from the publish step onto the reviewed drafts', async ({
    onboardingPage: page,
  }) => {
    await setupOnboardingFirstDraftsMocks(page);
    await page.reload();
    await page.getByTestId('onboarding-start-website').click();
    await page.getByTestId('onboarding-brand-submit').click();
    await expect(page.getByText('Round 1 twitter draft')).toBeVisible();
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(page.getByTestId('connect-row-twitter')).toBeVisible();
    await page.getByRole('button', { name: 'Skip', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Your first posts are ready' }),
    ).toBeVisible();
    for (const platform of ['twitter', 'instagram', 'linkedin']) {
      const card = page.getByTestId(`onboarding-publish-${platform}`);
      await expect(card).toContainText(`Round 1 ${platform} draft`);
      await expect(card).toContainText('Not connected');
      await expect(
        card.getByRole('button', { name: /^Connect / }),
      ).toBeVisible();
    }
    await page.getByRole('button', { name: 'Finish', exact: true }).click();
    await expect(page).toHaveURL(
      /\/test-org\/brand-1\/publishing\/posts\?status=draft$/,
    );
  });

  test('restores the channels after a reload', async ({
    onboardingPage: page,
  }) => {
    const { draftRequests } = await setupOnboardingFirstDraftsMocks(page);
    await page.reload();
    await page.getByTestId('onboarding-start-website').click();
    await page.getByTestId('onboarding-brand-submit').click();
    await expect(page.getByText('Round 1 twitter draft')).toBeVisible();
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(page.getByTestId('connect-row-twitter')).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('connect-row-twitter')).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'See all channels' }),
    ).toBeVisible();
    expect(draftRequests).toHaveLength(1);
  });

  test('falls back to brand context when a public profile is blocked', async ({
    personalEmailOnboardingPage: page,
  }) => {
    await setupOnboardingFirstDraftsMocks(page, { isScanFailing: true });
    await page.getByTestId('onboarding-start-website').click();
    await page
      .getByRole('textbox', { name: 'Website or social profile' })
      .fill('https://instagram.com/brand');
    await page.getByTestId('onboarding-brand-submit').click();
    const contextForm = page
      .locator('form')
      .filter({ hasText: "We couldn't read that link" });
    await expect(contextForm).toBeVisible();
    await contextForm
      .getByPlaceholder('Founders who ship fast')
      .fill('Indie founders');
    await contextForm.getByRole('button', { name: 'Redo Posts' }).click();
    await expect(page.getByText('Round 1 twitter draft')).toBeVisible();
  });

  test('shows the top bar without an app rail or an Apps button', async ({
    onboardingPage: page,
  }) => {
    await setupOnboardingFirstDraftsMocks(page);
    await page.reload();
    const topbar = page.getByTestId('onboarding-topbar');
    await expect(topbar.getByText('Agent', { exact: true })).toBeVisible();
    await expect(topbar.locator('[aria-current="step"]')).toHaveCount(0);
    await expect(topbar).toHaveCSS('height', '48px');
    await expect(page.getByTestId(/^app-rail-/)).toHaveCount(0);
    await expect(topbar.getByRole('button', { name: 'Apps' })).toHaveCount(0);
  });

  for (const viewport of [
    { height: 900, width: 1440 },
    { height: 844, width: 390 },
  ])
    test(`opens the account menu in the top bar and offers Sign out at ${viewport.width}px`, async ({
      onboardingPage: page,
    }) => {
      await page.setViewportSize(viewport);
      await page
        .getByTestId('onboarding-topbar')
        .getByRole('button', { name: 'Open account menu' })
        .click();
      await expect(
        page.getByRole('menuitem', { name: 'Sign out' }),
      ).toBeInViewport();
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
    await expect(page.getByTestId('onboarding-start-none')).toBeVisible();
  });

  test('accepts brand context without a website', async ({
    personalEmailOnboardingPage: page,
  }) => {
    const { draftRequests } = await setupOnboardingFirstDraftsMocks(page);
    const { answerRequests } = await setupOnboardingInterviewMocks(page);
    await page.reload();
    const drawer = page.getByTestId('agent-input-request-drawer');
    await page.getByTestId('onboarding-start-none').click();
    const freeText = page
      .getByTestId('onboarding-composer')
      .getByRole('textbox');
    for (const [question, answer] of [
      ['What does your brand do?', 'A software product'],
      ['Who is your audience?', 'Solo founders'],
      ['How should your brand sound?', 'Friendly'],
      ['What should your content achieve?', 'Find customers'],
      ['How often would you like to post?', 'Three times a week'],
    ] as const) {
      await expect(page.getByText(question, { exact: true })).toBeVisible();
      await expect(freeText).toBeEditable();
      await drawer.getByRole('button', { name: answer, exact: true }).click();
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
    await page.getByTestId('onboarding-start-website').click();
    await page
      .getByRole('textbox', { name: 'Website or social profile' })
      .fill('na');
    await page.getByTestId('onboarding-brand-submit').click();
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
