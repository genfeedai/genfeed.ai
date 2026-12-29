import { expect, test } from '@playwright/test';
import { APP_ROUTES } from '../../../../packages/contracts/src/constants/routes.constant';
import { apiGet, signUpNewTwinUser, type TwinUser } from './session';
import {
  CHECKOUT_HOST,
  credits,
  deliverCheckoutAgain,
  twinRequest,
} from './stripe';

const ANSWERS = [
  'A software product',
  'Solo founders',
  'Friendly',
  'Find customers',
  'Three times a week',
];

async function isOnboarded(user: TwinUser): Promise<boolean> {
  const me = await apiGet<{
    data: { attributes: { isOnboardingCompleted: boolean } };
  }>('/users/me', user);
  return me.data.attributes.isOnboardingCompleted;
}

test.describe('Provider twins — a new person starts for $5', () => {
  test('pays from the onboarding, gets the first posts and finishes', async ({
    context,
    page,
  }) => {
    const user = await signUpNewTwinUser();
    const before = await credits(user);
    await context.addCookies([
      {
        domain: 'localhost',
        name: user.cookie.name,
        path: '/',
        value: user.cookie.value,
      },
    ]);
    const twin = await twinRequest();
    // The browser has no proxy, so the twin's page is paid for it here.
    let payUrl = '';
    await page.route(`${CHECKOUT_HOST}/**`, async (route) => {
      payUrl = route.request().url();
      const paid = await twin.post(`${payUrl}/complete`, {
        maxRedirects: 0,
      });
      await route.fulfill({
        headers: { location: paid.headers().location ?? '' },
        status: 302,
      });
    });

    await page.goto(APP_ROUTES.ONBOARDING.BRAND, {
      waitUntil: 'domcontentloaded',
    });
    const questions = page.getByTestId('agent-input-request-drawer');
    await questions.getByRole('button', { name: /website yet/u }).click();
    for (const [index, answer] of ANSWERS.entries()) {
      await expect(page.getByText(`(${index + 1}/5)`).first()).toBeVisible();
      await questions
        .getByRole('button', { exact: true, name: answer })
        .click();
    }
    await page.getByTestId('onboarding-trial-pay').click();

    await expect(page.getByTestId(/^onboarding-draft-/u).first()).toBeVisible({
      timeout: 60000,
    });
    expect((await credits(user)).total).toBeGreaterThan(before.total);
    expect(await isOnboarded(user)).toBe(false);

    await page.getByRole('button', { exact: true, name: 'Continue' }).click();
    await page.getByRole('button', { exact: true, name: 'Skip' }).click();
    await expect(
      page.getByTestId(/^onboarding-publish-/u).first(),
    ).toBeVisible();
    expect(await isOnboarded(user)).toBe(false);
    await page.getByRole('button', { exact: true, name: 'Finish' }).click();
    await expect
      .poll(async () => await isOnboarded(user), { timeout: 30000 })
      .toBe(true);

    const settled = (await credits(user)).total;
    await deliverCheckoutAgain(twin, payUrl);
    expect((await credits(user)).total).toBe(settled);
    await twin.dispose();
  });
});
