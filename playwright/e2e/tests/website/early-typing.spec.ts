import { IS_YOUTUBE_OUTLIERS_PAUSED } from '@genfeedai/contracts';
import { expect, type Page, test } from '@playwright/test';

/**
 * The website's forms are readable before their scripts load, so a visitor on
 * a slow connection can type first. What they typed has to reach the form once
 * the scripts run, or the submit button stays disabled beside a filled field.
 */
async function holdScripts(page: Page): Promise<() => void> {
  let release: () => void = () => undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/_next/static/**/*.js*', async (route) => {
    await released;
    await route.continue();
  });
  return release;
}

const FORMS = [
  {
    field: 'Email address',
    path: '/',
    value: 'reader@example.com',
  },
  {
    field: /Website URL/,
    path: '/brand-os',
    value: 'https://example.com',
  },
  {
    field: /Manual brand guidance/,
    path: '/brand-os',
    value: 'A calm, plain-spoken studio for independent makers.',
  },
  {
    field: /YouTube URL/,
    path: '/tools/youtube-long-form',
    value: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  },
  {
    field: /YouTube URL/,
    path: '/tools/youtube-clipper',
    value: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  },
  // The paused outlier finder shows a notice and no form.
  ...(IS_YOUTUBE_OUTLIERS_PAUSED
    ? []
    : [
        {
          field: /YouTube channel/,
          path: '/tools/youtube-outliers',
          value: 'https://www.youtube.com/@channel',
        },
      ]),
] as const;

test.describe('Website forms filled in before the scripts load', () => {
  for (const { field, path, value } of FORMS) {
    test(`${path} keeps and accepts ${field}`, async ({ page }) => {
      const release = await holdScripts(page);
      await page.goto(path, { waitUntil: 'domcontentloaded' });

      const input = page.getByRole('textbox', { name: field }).first();
      const submit = page
        .locator('form')
        .filter({ has: input })
        .locator('button[type="submit"]');
      await input.fill(value);
      await expect(submit).toBeDisabled();

      release();

      await expect(submit).toBeEnabled();
      await expect(input).toHaveValue(value);
    });
  }
});
