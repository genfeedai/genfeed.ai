import { expect, type Locator, test } from '../../fixtures/website.fixture';

async function expectTappable(control: Locator) {
  await expect(control).toBeInViewport({ ratio: 1 });
  await expect
    .poll(() =>
      control.evaluate((element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return element.contains(
          document.elementFromPoint(x + width / 2, y + height / 2),
        );
      }),
    )
    .toBe(true);
}

test.use({ hasTouch: true, isMobile: true });

for (const viewport of [
  { width: 375, height: 667 },
  { width: 412, height: 915 },
]) {
  for (const locale of ['', '/fr', '/de', '/es']) {
    const path = `${locale}/christmas`;
    test(`mobile poster and questionnaire on ${path} at ${viewport.width}`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      // A self-hosted build never requests the region or renders consent.
      let requestedRegion = false;
      await page.route('**/api/consent-region', (route) => {
        requestedRegion = true;
        return route.fulfill({ json: { isConsentRequired: true } });
      });
      const banner = page.locator(
        'section[aria-labelledby="consent-banner-title"]',
      );
      const choices = banner.getByRole('button');
      for (const gift of [
        '',
        'partner',
        'kids',
        'mum',
        'parents',
        'everything',
        'grandparents',
      ]) {
        await page.goto(
          `${path}${gift ? `/${gift}` : ''}?utm_source=meta&session=private`,
          { waitUntil: 'domcontentloaded' },
        );
        const header = page.locator('header:visible');
        const poster = header.locator('a[href*="/christmas/start"]');
        await expect(poster).toHaveAttribute(
          'href',
          `${path}/start?${gift && `recipient=${gift}&`}utm_source=meta`,
        );
        await expect(header.locator('a[href*="/sign-up"]')).toHaveCount(0);
        if (
          requestedRegion ||
          process.env.NEXT_PUBLIC_GENFEED_CLOUD === 'true'
        ) {
          await expect(banner).toBeVisible();
        }
        await expectTappable(poster);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(viewport.width);
      }
      await page.locator('header:visible a[href*="/christmas/start"]').tap();
      await page.waitForURL(
        `${path}/start?recipient=grandparents&utm_source=meta`,
      );
      await expect(page.getByRole('radiogroup')).toBeVisible();
      await expect(
        page.locator('header:visible a[href*="/sign-up"]'),
      ).toHaveCount(0);
      const next = page
        .locator('[data-film-navigation]')
        .getByRole('button')
        .last();
      const back = page
        .locator('[data-film-navigation]')
        .getByRole('button')
        .first();
      // A tapped answer moves on by itself; Continue serves an answered step.
      const answerAndContinue = async () => {
        const answer = page.getByRole('radiogroup').getByRole('radio').first();
        await expectTappable(answer);
        await answer.tap();
        await expect(page).toHaveURL(/step=2/);
        await expectTappable(back);
        await back.tap();
        await expect(page).not.toHaveURL(/step=2/);
        await expectTappable(next);
        await next.tap();
        await expect(page).toHaveURL(/step=2/);
      };
      if (
        !requestedRegion &&
        process.env.NEXT_PUBLIC_GENFEED_CLOUD !== 'true'
      ) {
        await expect(banner).toHaveCount(0);
        await answerAndContinue();
        return;
      }
      await expectTappable(choices.first());
      await expectTappable(choices.last());
      await answerAndContinue();
      await expect(banner).toBeVisible();
      await choices.nth(viewport.width === 375 ? 0 : 1).tap();
      await expect(banner).toBeHidden();
      await expectTappable(back);
    });
  }
}
