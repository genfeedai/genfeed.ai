import { expect, type Page, test } from '../../fixtures/website.fixture';

/**
 * The footer newsletter sign-up is one field with the submit arrow inside it:
 * Enter and the arrow do the same thing, and there is no separate Subscribe
 * button. The public API is mocked, so this checks the page, not the mailer.
 */
async function mockNewsletterApi(page: Page, outcome: 'ok' | 'fail') {
  await page.route('**/brands/slug*', (route) =>
    route.fulfill({
      body: JSON.stringify({
        data: {
          attributes: { label: 'Genfeed' },
          id: 'brand-1',
          type: 'brand',
        },
      }),
      contentType: 'application/json',
      status: 200,
    }),
  );
  await page.route('**/newsletter/subscribe', (route) =>
    outcome === 'ok'
      ? route.fulfill({
          body: '{}',
          contentType: 'application/json',
          status: 201,
        })
      : route.fulfill({
          body: '{}',
          contentType: 'application/json',
          status: 500,
        }),
  );
}

async function openFooterForm(page: Page) {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  const form = page.locator('footer').getByRole('form', {
    name: 'Subscribe by email',
  });
  await form.scrollIntoViewIfNeeded();
  return form;
}

test.describe('Website newsletter sign-up', () => {
  test('puts the submit arrow inside the field and submits with Enter', async ({
    page,
  }) => {
    await mockNewsletterApi(page, 'ok');
    const form = await openFooterForm(page);
    const email = form.getByRole('textbox', { name: 'Email address' });
    const arrow = form.getByRole('button', { name: 'Subscribe' });

    await expect(arrow).toBeDisabled();
    // The arrow sits in the same bordered group as the field, not beside it.
    await expect(form.getByRole('group').getByRole('button')).toHaveCount(1);
    await expect(form.getByRole('group').getByRole('textbox')).toHaveCount(1);

    await email.fill('reader@example.com');
    await expect(arrow).toBeEnabled();
    await email.press('Enter');

    await expect(
      page.getByText('Check your inbox and confirm to finish subscribing.'),
    ).toBeVisible();
  });

  test('says so when the sign-up fails and keeps the field', async ({
    page,
  }) => {
    await mockNewsletterApi(page, 'fail');
    const form = await openFooterForm(page);

    await form
      .getByRole('textbox', { name: 'Email address' })
      .fill('reader@example.com');
    await form.getByRole('button', { name: 'Subscribe' }).click();

    await expect(
      page.locator('footer').getByText('That did not go through'),
    ).toBeVisible();
    // The API client's own error toast can mark the page aria-hidden, so read
    // the field by selector rather than by role.
    await expect(page.locator('footer input[type="email"]')).toHaveValue(
      'reader@example.com',
    );
  });
});

test.describe('Website newsletter sign-up on a phone', () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    viewport: { height: 844, width: 390 },
  });

  test('is a full-width field with a thumb-sized arrow and no overflow', async ({
    page,
  }) => {
    const form = await openFooterForm(page);
    const group = form.getByRole('group');
    const arrow = form.getByRole('button', { name: 'Subscribe' });

    const box = await group.boundingBox();
    const arrowBox = await arrow.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(46);
    expect(box?.width).toBeGreaterThan(300);
    expect(arrowBox?.width).toBeGreaterThanOrEqual(44);
    expect(arrowBox?.height).toBeGreaterThanOrEqual(44);

    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
