import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { expect, test } from '../../fixtures/onboarding.fixture';
import { setupOnboardingFirstDraftsMocks } from '../../utils/onboarding-first-drafts-mocks';

/**
 * A new organization has no free credits (#12715). It pays the $5 start while
 * its brand link is read, and the payment is what writes the first X,
 * Instagram and LinkedIn posts. Nothing in this flow can be skipped.
 */
test.describe('Paid trial onboarding', () => {
  test.setTimeout(120_000);

  test('reads the link while the member picks how to pay and writes nothing before the payment', async ({
    neverPaidOnboardingPage: page,
  }) => {
    const { draftRequests } = await setupOnboardingFirstDraftsMocks(page);
    await page.reload();
    await page.getByRole('button', { name: 'Continue', exact: true }).click();

    await expect(
      page.getByRole('heading', { name: 'Start your trial' }),
    ).toBeVisible();
    await expect(
      page.getByRole('radiogroup', { name: 'Plan' }).getByRole('radio'),
    ).toHaveCount(4);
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
    await expect(page.getByRole('link', { name: 'Sign out' })).toBeVisible();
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
    await expect(page.getByTestId('connect-card-twitter')).toBeVisible();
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
});
