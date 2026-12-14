import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { expect, test } from '../../fixtures/onboarding.fixture';
import { setupOnboardingFirstDraftsMocks } from '../../utils/onboarding-first-drafts-mocks';
import { setupOnboardingInterviewMocks } from '../../utils/onboarding-interview-mocks';

/**
 * A new organization has no free credits (#12715). It pays the $5 start while
 * its brand link is read, and the payment is what writes the first X,
 * Instagram and LinkedIn posts. Nothing in this flow can be skipped.
 */
test.describe('Paid trial onboarding', () => {
  test.setTimeout(120_000);

  test('starts on the agent picker with the $5 trial and connects an agent with one prompt', async ({
    neverPaidOnboardingPage: page,
  }) => {
    const { draftRequests } = await setupOnboardingFirstDraftsMocks(page);
    await page.reload();

    await expect(
      page.getByRole('heading', { name: 'Where do you do your work?' }),
    ).toBeVisible();
    await expect(
      page.getByText('Start with a $5 trial, get $10 of credits'),
    ).toBeVisible();
    await page
      .getByRole('list', { name: 'AI agents' })
      .getByRole('button', { name: 'Claude' })
      .click();

    await expect(
      page.getByRole('heading', { name: 'Connect Genfeed to Claude' }),
    ).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'Copy prompt and open Claude' }),
    ).toHaveAttribute('href', 'https://claude.ai/new');
    await page.getByTestId('onboarding-connect-prompt').click();
    await expect(page.getByText(/Genfeed MCP server URL: /)).toBeVisible();

    await page.getByRole('button', { name: 'Back' }).click();
    await page.getByRole('button', { name: 'Right here in Genfeed' }).click();
    await expect(
      page.getByRole('textbox', { name: 'Website or social profile' }),
    ).toBeVisible();
    expect(draftRequests).toHaveLength(0);
  });

  test('keeps every rail app off during onboarding and explains why on hover', async ({
    neverPaidOnboardingPage: page,
  }) => {
    await setupOnboardingFirstDraftsMocks(page);
    await page.reload();

    const rail = page.getByTestId('onboarding-rail');
    const library = rail.getByTestId('app-rail-item-library');
    await expect(library).toHaveAttribute('aria-disabled', 'true');
    await library.hover();
    await expect(
      page.getByTestId('app-rail-preview-onboarding-library'),
    ).toContainText('Opens once you finish onboarding.');
    await library.click({ force: true });
    await expect(page).toHaveURL(/\/onboarding\/brand/);
    await expect(rail.getByTestId('app-rail-settings')).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  test('reads the link while the member picks how to pay and writes nothing before the payment', async ({
    neverPaidOnboardingPage: page,
  }) => {
    const { draftRequests } = await setupOnboardingFirstDraftsMocks(page);
    await page.reload();
    await page.getByRole('button', { name: 'Right here in Genfeed' }).click();
    await page.getByRole('button', { name: 'Continue', exact: true }).click();

    await expect(
      page.getByRole('heading', { name: 'Start your trial' }),
    ).toBeVisible();
    const plans = page.getByRole('radiogroup', { name: 'Plan' });
    await expect(plans.getByRole('radio')).toHaveCount(5);
    await expect(
      plans.getByRole('radio', { name: /^Start with \$5/ }),
    ).toBeChecked();
    for (const name of [/^Creator\b/, /^Pro\b/, /^Team\b/, /^Scale\b/]) {
      await expect(plans.getByRole('radio', { name })).toBeVisible();
    }
    for (const platform of ['twitter', 'instagram', 'linkedin'])
      await expect(page.getByTestId(`onboarding-slot-${platform}`)).toHaveCount(
        0,
      );
    await expect(page.getByRole('button', { name: 'Pay $5' })).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Skip onboarding' }),
    ).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: 'Skip', exact: true }),
    ).toHaveCount(0);
    // Sign out lives in the account menu at the bottom of the rail.
    await expect(
      page
        .getByTestId('onboarding-rail')
        .getByRole('button', { name: 'Open account menu' }),
    ).toBeEnabled();
    await expect(
      page.getByRole('button', { name: 'Your first posts' }),
    ).toBeDisabled();
    expect(draftRequests).toHaveLength(0);
  });

  test('pays, comes back to the onboarding and gets the three posts', async ({
    neverPaidOnboardingPage: page,
  }) => {
    const { draftRequests } = await setupOnboardingFirstDraftsMocks(page);
    await page.reload();
    await page.getByRole('button', { name: 'Right here in Genfeed' }).click();
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.getByRole('button', { name: 'Pay $5' }).click();

    await expect(page).toHaveURL(/\/onboarding\/brand\?checkout=success$/);
    for (const platform of ['twitter', 'instagram', 'linkedin'])
      await expect(page.getByText(`Round 1 ${platform} draft`)).toBeVisible();
    await expect(page.getByTestId('preview-account-header')).toHaveCount(3);
    await expect(
      page.getByRole('button', { name: 'Your first posts' }),
    ).toHaveAttribute('aria-current', 'step');
    await expect(
      page.getByRole('button', { name: 'Skip onboarding' }),
    ).toBeVisible();
    expect(draftRequests).toHaveLength(1);

    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(page.getByTestId('connect-row-twitter')).toBeVisible();
  });

  test('says a cancelled checkout charged nothing and keeps the trial open', async ({
    neverPaidOnboardingPage: page,
  }) => {
    const { draftRequests } = await setupOnboardingFirstDraftsMocks(page);
    await page.goto(`${APP_ROUTES.ONBOARDING.BRAND}?checkout=cancelled`);

    await expect(
      page.getByText('Checkout was cancelled. Nothing was charged.'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Pay $5' })).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Skip onboarding' }),
    ).toHaveCount(0);
    expect(draftRequests).toHaveLength(0);
  });
  test('saves button-first interview answers before in-chat payment and generates from the saved kit', async ({
    neverPaidOnboardingPage: page,
  }, testInfo) => {
    const { draftRequests } = await setupOnboardingFirstDraftsMocks(page);
    const { answerRequests } = await setupOnboardingInterviewMocks(page);
    const agentTurns: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && /\/agent\//.test(request.url()))
        agentTurns.push(request.url());
    });
    await page.reload();
    await page.getByRole('button', { name: 'Right here in Genfeed' }).click();
    await page
      .getByRole('button', { name: 'Tell us about your brand' })
      .click();
    await page.getByRole('button', { name: 'Start brand interview' }).click();
    await expect(page.getByRole('textbox')).toHaveCount(0);
    await page
      .getByRole('button', { name: 'A software product', exact: true })
      .click();
    await expect(
      page.getByRole('button', { name: 'Solo founders', exact: true }),
    ).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath('interview-desktop.png'),
      fullPage: true,
    });
    await page.getByRole('button', { name: 'Input', exact: true }).click();
    const input = page.getByRole('textbox', { name: 'Who is your audience?' });
    await expect(input).toHaveAttribute('maxlength', '200');
    await input.fill('Independent founders building their first business');
    await page.getByRole('button', { name: 'Save answer' }).click();
    await expect(
      page.getByRole('button', { name: 'Input', exact: true }),
    ).toHaveCount(0);
    await page.getByRole('button', { name: 'Friendly', exact: true }).click();
    await page
      .getByRole('button', { name: 'Find customers', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Three times a week', exact: true })
      .click();
    await expect(
      page.getByRole('heading', { name: 'Your brand kit', exact: true }),
    ).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 1200 });
    await page
      .getByRole('heading', { name: 'Your brand kit', exact: true })
      .evaluate((element) => element.scrollIntoView({ block: 'start' }));
    await page.screenshot({
      path: testInfo.outputPath('interview-payment-desktop.png'),
      fullPage: true,
    });
    await page.setViewportSize({ width: 1280, height: 720 });
    expect(answerRequests).toEqual([
      {
        answer: 'A software product',
        fieldKey: 'description',
        isOnboarding: true,
      },
      {
        answer: 'Independent founders building their first business',
        fieldKey: 'audience',
        isOnboarding: true,
      },
      { answer: 'Friendly', fieldKey: 'tone', isOnboarding: true },
      { answer: 'Find customers', fieldKey: 'goals', isOnboarding: true },
      {
        answer: 'Three times a week',
        fieldKey: 'frequency',
        isOnboarding: true,
      },
    ]);
    expect(agentTurns).toEqual([]);
    expect(draftRequests).toEqual([]);
    await page.reload();
    await expect(
      page.getByRole('button', { name: 'Pay $5', exact: true }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Your brand', exact: true }).click();
    await expect(
      page.getByRole('button', { name: 'Start brand interview' }),
    ).toHaveCount(0);
    await page.getByRole('button', { name: 'Review my brand kit' }).click();
    await page.getByRole('button', { name: 'Pay $5', exact: true }).click();
    await expect(page).toHaveURL(/checkout=success/);
    await expect(page.getByText('Round 1 twitter draft')).toBeVisible();
    expect(draftRequests).toEqual([{}]);
  });

  test('resumes saved interview answers on a phone without an arbitrary prompt bar', async ({
    neverPaidOnboardingPage: page,
  }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await setupOnboardingFirstDraftsMocks(page);
    const { answerRequests } = await setupOnboardingInterviewMocks(page);
    await page.reload();
    await page.getByRole('button', { name: 'Right here in Genfeed' }).click();
    await page
      .getByRole('button', { name: 'Tell us about your brand' })
      .click();
    await page.getByRole('button', { name: 'Start brand interview' }).click();
    await page
      .getByRole('button', { name: 'A service business', exact: true })
      .click();
    await expect(
      page.getByRole('button', { name: 'Solo founders', exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole('button', { name: 'Solo founders', exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('textbox')).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: 'A service business', exact: true }),
    ).toHaveCount(0);
    expect(answerRequests).toHaveLength(1);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: testInfo.outputPath('interview-mobile.png'),
      fullPage: true,
    });
  });
  test('recovers a committed final answer after losing its response without starting another interview', async ({
    neverPaidOnboardingPage: page,
  }) => {
    const { draftRequests } = await setupOnboardingFirstDraftsMocks(page);
    const { answerRequests, startRequests } =
      await setupOnboardingInterviewMocks(page, { isFinalResponseLost: true });
    await page.reload();
    await page.getByRole('button', { name: 'Right here in Genfeed' }).click();
    await page
      .getByRole('button', { name: 'Tell us about your brand' })
      .click();
    await page.getByRole('button', { name: 'Start brand interview' }).click();
    for (const name of [
      'A service business',
      'Solo founders',
      'Friendly',
      'Find customers',
      'Three times a week',
    ]) {
      await page.getByRole('button', { name, exact: true }).click();
    }
    await expect.poll(() => answerRequests.length).toBe(5);
    await page.reload();
    await expect(page.getByRole('button', { name: /Review/ })).toBeVisible();
    await page.getByRole('button', { name: /Review/ }).click();
    await expect(
      page.getByRole('heading', { name: 'Your brand kit', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Pay $5', exact: true }),
    ).toBeEnabled();
    expect(startRequests).toHaveLength(1);
    expect(answerRequests).toHaveLength(5);
    expect(draftRequests).toHaveLength(0);
  });
});
