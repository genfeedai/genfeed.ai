import { expect, type Page, test } from '../../fixtures/website.fixture';

/**
 * The Christmas film offer, the photos page and its upload flow, thank-you page and private
 * photos page. The events API is mocked: this checks the pages, not Stripe or
 * the image generation behind them.
 */
const IMAGE =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

const order = (overrides: Record<string, unknown> = {}) => ({
  emailMasked: 'b***@example.com',
  expiresAt: '2027-01-08T00:00:00.000Z',
  looks: [
    {
      failed: [],
      images: [1, 2, 3].map((n) => ({
        height: 1,
        url: `${IMAGE}#${n}`,
        width: 1,
      })),
      key: 'christmas-card',
      label: 'Christmas card',
    },
  ],
  photoCount: 3,
  slug: 'christmas',
  status: 'ready',
  ...overrides,
});

async function mockEventsApi(
  page: Page,
  routes: {
    checkoutUrl?: string;
    order?: object | 404;
    session?: object;
  } = {},
) {
  await page.route('**/public/events/uploads', (route) =>
    route.fulfill({ json: { uploadId: 'up-1' }, status: 201 }),
  );
  await page.route('**/public/events/christmas/checkout', (route) =>
    route.fulfill({
      json: { url: routes.checkoutUrl ?? '/christmas/thanks?session_id=cs_1' },
    }),
  );
  await page.route('**/public/events/checkout-sessions/*', (route) =>
    route.fulfill({
      json: routes.session ?? {
        emailMasked: 'b***@example.com',
        status: 'ready',
      },
    }),
  );
  await page.route('**/public/events/orders/resend', (route) =>
    route.fulfill({ status: 204 }),
  );
  await page.route('**/public/events/orders/*', (route) =>
    routes.order === 404
      ? route.fulfill({ status: 404 })
      : route.fulfill({ json: routes.order ?? order() }),
  );
}

test.describe('Website Christmas page', () => {
  for (const [locale, film, start, photos, photosLink] of [
    [
      '',
      'Your own Christmas film, starring you',
      'Create my free poster',
      'Your photo, Christmas ready',
      'See Christmas photos',
    ],
    [
      '/fr',
      'Votre film de Noël, avec vous dans le premier rôle',
      'Créer mon affiche gratuite',
      'Votre photo, prête pour Noël',
      'Voir les photos de Noël',
    ],
    [
      '/de',
      'Euer eigener Weihnachtsfilm mit euch in den Hauptrollen',
      'Mein kostenloses Plakat gestalten',
      'Dein Foto, bereit für Weihnachten',
      'Weihnachtsfotos ansehen',
    ],
    [
      '/es',
      'Tu película de Navidad, contigo en el papel protagonista',
      'Crear mi cartel gratis',
      'Tu foto, lista para Navidad',
      'Ver las fotos de Navidad',
    ],
  ] as const) {
    test(`sells the film first on ${locale}/christmas and links to the photos page`, async ({
      page,
    }) => {
      await page.setViewportSize({ height: 844, width: 390 });
      await page.goto(`${locale}/christmas`, { waitUntil: 'domcontentloaded' });
      const heading = page.getByRole('heading', { level: 1 });
      await expect(heading).toHaveText(film);
      await expect(heading).toBeVisible();

      // Photos are one upsell card that leads to their own page.
      await expect(
        page.getByRole('heading', { level: 2, name: photos, exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole('link', { name: photosLink }),
      ).toHaveAttribute('href', `${locale}/christmas/photos`);

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);

      // Use the hero's own button, even when the sticky bar is visible.
      await page
        .locator('[data-landing-hero-cta]')
        .getByRole('link', { name: start })
        .click();
      await expect(page).toHaveURL(new RegExp(`${locale}/christmas/start$`));
      await expect(page.getByRole('radiogroup')).toBeVisible();
    });
  }

  for (const [locale, photos, how, action] of [
    [
      '',
      'Your photo, Christmas ready',
      'Turn your photo into Christmas in one tap',
      'Make my photos',
    ],
    [
      '/fr',
      'Votre photo, prête pour Noël',
      'Transformez votre photo en Noël d’un seul geste',
      'Créer mes photos',
    ],
    [
      '/de',
      'Dein Foto, bereit für Weihnachten',
      'Mach aus deinem Foto Weihnachten, mit einem Fingertipp',
      'Meine Fotos erstellen',
    ],
    [
      '/es',
      'Tu foto, lista para Navidad',
      'Convierte tu foto en Navidad con un toque',
      'Crear mis fotos',
    ],
  ] as const) {
    test(`offers the photo packs on ${locale}/christmas/photos without overflowing a phone`, async ({
      page,
    }) => {
      await page.setViewportSize({ height: 844, width: 390 });
      await page.goto(`${locale}/christmas/photos`, {
        waitUntil: 'domcontentloaded',
      });
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(photos);
      await expect(
        page.getByRole('heading', { level: 2, name: how }),
      ).toBeVisible();
      const pack = page
        .getByRole('listitem')
        .filter({ has: page.getByText(/^3 (photos|fotos)$/i) });
      if (locale === '') {
        await expect(
          page.getByText('One-time payment. No subscription, no account.'),
        ).toBeVisible();
        await expect(pack.getByText('$4.99', { exact: true })).toBeVisible();
      } else {
        await expect(pack.getByText(/^4,99\s€$/)).toBeVisible();
        await expect(page.getByText('$4.99')).toHaveCount(0);
      }
      // A link leads back to the film page; on English the logo does too
      // (localized pages share the locale top bar, whose logo goes home).
      await expect(
        page
          .locator(`[data-christmas-page] a[href="${locale}/christmas"]`)
          .first(),
      ).toBeAttached();
      if (locale === '') {
        await expect(page.getByRole('link', { name: /home$/ })).toHaveAttribute(
          'href',
          '/christmas',
        );
      }

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);

      const start = page.locator('[data-landing-hero-cta]');
      await expect(start).toHaveAccessibleName(action);
      await expect(async () => {
        await start.click();
        await expect(
          page.getByRole('dialog').getByTestId('christmas-photo-input'),
        ).toBeAttached({
          timeout: 1500,
        });
      }).toPass({ timeout: 10000 });
    });
  }

  test('keeps the hero buttons in place when the countdown starts', async ({
    browser,
    page,
  }) => {
    const viewport = { height: 844, width: 390 };
    const ctaTop = async (target: Page) => {
      await target.evaluate(() => document.fonts.ready.then(() => undefined));
      return target
        .locator('[data-landing-hero-cta]')
        .evaluate((cta) => cta.getBoundingClientRect().top + window.scrollY);
    };

    const serverOnly = await browser.newContext({
      javaScriptEnabled: false,
      viewport,
    });
    const serverPage = await serverOnly.newPage();
    await serverPage.goto(
      new URL('/de/christmas', test.info().project.use.baseURL).href,
    );
    const before = await ctaTop(serverPage);
    await serverOnly.close();

    await page.setViewportSize(viewport);
    // With a days-left badge, and without one once Christmas is over.
    for (const [now, countdown] of [
      ['2026-12-16T12:00:00Z', 'Nur noch 7 Tage'],
      ['2026-12-27T12:00:00Z', 'Weihnachten 2027 ist in'],
    ]) {
      await page.clock.setFixedTime(new Date(now));
      await page.goto('/de/christmas');
      await expect(page.getByText(countdown)).toBeVisible();
      expect(Math.abs((await ctaTop(page)) - before)).toBeLessThanOrEqual(1);
    }
  });

  test('leads from the film hero to the examples, the versions and the guarantee', async ({
    page,
  }) => {
    await page.setViewportSize({ height: 844, width: 390 });
    await page.goto('/de/christmas', { waitUntil: 'domcontentloaded' });

    await page
      .locator('[data-landing-hero-cta]')
      .getByRole('link', { name: 'Beispiel ansehen' })
      .click();
    await expect(page).toHaveURL(/#film-examples$/);

    const versions = page.locator('#film-versions');
    const versionsHeading = versions.getByRole('heading', {
      level: 2,
      name: 'Wähle deinen Film',
    });
    await versionsHeading.scrollIntoViewIfNeeded();
    await expect(versionsHeading).toBeInViewport();
    const keepsake = versions
      .getByRole('listitem')
      .filter({ hasText: '3:00' })
      .first();
    await expect(keepsake.getByText('59,90 €')).toBeVisible();
    await expect(versions.getByText('Am beliebtesten')).toHaveCount(0);
    await expect(
      keepsake.getByText('Geschichte vor der Vertonung prüfen'),
    ).toBeVisible();

    await expect(
      page.getByRole('heading', {
        level: 2,
        name: 'Begeistert oder Geld zurück',
      }),
    ).toBeVisible();
  });

  test('shows example scenes, moving clips and photos beside their characters on a small phone', async ({
    page,
  }) => {
    await page.setViewportSize({ height: 812, width: 375 });
    await page.goto('/christmas', { waitUntil: 'domcontentloaded' });

    await expect(
      page.getByRole('heading', {
        level: 2,
        name: 'Every scene drawn around your story',
      }),
    ).toBeVisible();

    await expect(
      page.getByRole('heading', {
        level: 2,
        name: 'The key moments come to life',
      }),
    ).toBeVisible();
    const clips = page.locator('video[data-film-clip]');
    await expect(clips).toHaveCount(2);
    for (const clip of await clips.all()) {
      await expect(clip).toHaveJSProperty('muted', true);
      await expect(clip).toHaveAttribute('src', /\/clips\/[a-z-]+\.mp4$/);
      await expect(clip).toHaveAttribute('poster', /\.webp$/);
    }

    const castHeading = page.getByRole('heading', {
      level: 2,
      name: 'From your photo to the star of the film',
    });
    await expect(castHeading).toBeVisible();
    const cast = page.locator('section').filter({ has: castHeading });
    await expect(cast.getByText('Your photo', { exact: true })).toHaveCount(3);
    await expect(cast.getByText('In your film', { exact: true })).toHaveCount(
      3,
    );

    await expect(
      page.getByRole('heading', { level: 3, name: 'Watch it together' }),
    ).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('looks like Christmas and keeps Genfeed to one quiet line', async ({
    page,
  }) => {
    await page.goto('/christmas', { waitUntil: 'domcontentloaded' });

    await expect(
      page.locator('[data-christmas-backdrop]').first(),
    ).toBeAttached();
    // No promo block: the old "From brief to feed" card is gone.
    await expect(
      page.getByRole('heading', { name: 'From brief to feed' }),
    ).toHaveCount(0);
    await expect(
      page.getByRole('link', { name: 'Discover Genfeed' }),
    ).toHaveAttribute('href', /utm_source=event-christmas/);
  });

  test('hydrates the mobile storefront and opens the free poster questionnaire', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/christmas/partner');

    await page
      .getByRole('link', { name: 'Create my free poster' })
      .first()
      .click();
    const recipients = page.getByRole('radiogroup');
    await expect(recipients).toBeVisible();
    await expect(page).toHaveURL(/\/christmas\/start\?recipient=partner$/);

    // Each question is a step in the address: Back returns to the last one,
    // and a reload keeps the answers.
    // A tap on an answer moves on by itself.
    await recipients.getByRole('radio').nth(1).click();
    await expect(page).toHaveURL(/step=2$/);
    await page.reload();
    await expect(page).toHaveURL(/step=2$/);
    await page.goBack();
    await expect(page).toHaveURL(/step=1$/);
    await expect(
      page.getByRole('radiogroup').getByRole('radio').nth(1),
    ).toBeChecked();
    expect(errors).toEqual([]);
  });

  for (const [locale, start, without] of [
    ['', 'Create my free poster', 'Continue without a photo'],
    ['/fr', 'Créer mon affiche gratuite', 'Continuer sans photo'],
    ['/de', 'Mein kostenloses Plakat gestalten', 'Ohne Foto weiter'],
    ['/es', 'Crear mi cartel gratis', 'Continuar sin foto'],
  ] as const) {
    test(`reaches the free poster by tapping on ${locale}/christmas/start`, async ({
      page,
    }) => {
      const width = 375;
      await page.setViewportSize({ height: 667, width });
      await page.goto(`${locale}/christmas/start?recipient=grandparents`);

      const bar = page.locator('[data-film-navigation]').getByRole('button');
      const names = page.locator('main').getByRole('textbox');
      // Four story questions, each answered with one tap.
      for (const step of [2, 3, 4, 5]) {
        await page.getByRole('radiogroup').getByRole('radio').first().click();
        await expect(page).toHaveURL(new RegExp(`step=${step}$`));
      }
      await names.first().fill('Anna');
      await names.nth(1).fill('Karl');
      await bar.last().click();
      await page.getByRole('button', { name: without }).click();
      // The photo is optional: age, skin tone and hair stand in for it.
      const looks = page.getByRole('radiogroup');
      await expect(looks).toHaveCount(6);
      for (const look of await looks.all()) {
        await look.getByRole('radio').first().click();
      }
      await bar.last().click();

      await page.locator('input[type="email"]').fill('anna@example.com');
      const submit = bar.last();
      await expect(submit).toHaveText(start);
      await expect(submit).toBeEnabled();
      const box = await submit.boundingBox();
      expect(box?.x).toBeGreaterThanOrEqual(0);
      expect((box?.x ?? 0) + (box?.width ?? width)).toBeLessThanOrEqual(width);
    });
  }

  for (const locale of ['', '/fr', '/de', '/es']) {
    test(`offers only the free poster in the top bar of ${locale}/christmas on a desktop`, async ({
      page,
    }) => {
      await page.setViewportSize({ height: 900, width: 1280 });
      const header = page.locator('header:visible');
      for (const path of [
        '/christmas',
        '/christmas/grandparents',
        '/christmas/start',
      ]) {
        await page.goto(`${locale}${path}`, { waitUntil: 'domcontentloaded' });
        await expect(header).toHaveCount(1);
        await expect(header.locator('a[href*="/sign-up"]')).toHaveCount(0);
      }

      await page.goto(`${locale}/christmas/grandparents`);
      await page.locator('#film-versions').scrollIntoViewIfNeeded();
      const poster = header.locator('a[href*="/christmas/start"]');
      await expect(poster).toBeVisible();
      await expect(poster).toHaveAttribute('href', /recipient=grandparents/);
    });
  }

  test('lets the logo sit on the hero and fills the top bar once the page scrolls', async ({
    page,
  }) => {
    await page.goto('/christmas', { waitUntil: 'domcontentloaded' });

    const bar = page.locator('header').first();
    const CLEAR = /^rgba\(0, 0, 0, 0\)$|^transparent$/;
    const opaque = (color: string) => !CLEAR.test(color);
    const fill = () =>
      bar.evaluate((el) => getComputedStyle(el).backgroundColor);

    await expect(bar.getByRole('link', { name: /home$/ })).toBeVisible();
    // The fill can still be easing out for a moment after hydration, so poll
    // for it to settle; the received value is the computed colour.
    await expect.poll(fill, { timeout: 3000 }).toMatch(CLEAR);
    // The hero starts at the top of the page, under the logo.
    const heroTop = await page
      .locator('[data-christmas-backdrop]')
      .first()
      .evaluate((el) => el.getBoundingClientRect().top);
    expect(heroTop).toBeLessThanOrEqual(0);

    await page.evaluate(() => window.scrollTo(0, 600));
    await expect.poll(async () => opaque(await fill())).toBe(true);
  });

  test('opens an example photo full size and lets a visitor zoom in', async ({
    page,
  }) => {
    await page.goto('/christmas/photos', { waitUntil: 'domcontentloaded' });

    // The click can land before the page has hydrated: retry until it opens.
    await expect(async () => {
      await page
        .getByRole('button', { name: 'Christmas card' })
        .first()
        .click();
      await expect(page.getByRole('dialog')).toBeVisible({ timeout: 1500 });
    }).toPass();
    await expect(page.getByRole('button', { name: 'Zoom in' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('offers a camera and a library choice that take photos only', async ({
    page,
  }) => {
    await page.goto('/christmas/photos', { waitUntil: 'domcontentloaded' });

    await expect(async () => {
      await page
        .getByRole('button', { name: 'Make my photos' })
        .first()
        .click();
      await expect(page.getByRole('dialog')).toBeVisible({ timeout: 1500 });
    }).toPass();
    await expect(
      page.getByRole('button', { name: 'Take a photo' }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Choose a photo' }),
    ).toBeVisible();
    await expect(page.getByTestId('christmas-camera-input')).toHaveAttribute(
      'capture',
      'user',
    );
    await expect(page.getByTestId('christmas-photo-input')).toHaveAttribute(
      'accept',
      'image/jpeg,image/png,image/webp',
    );
  });

  test('takes a photo and looks through checkout to the thank-you page', async ({
    page,
  }) => {
    await mockEventsApi(page);
    await page.goto('/christmas/photos', { waitUntil: 'domcontentloaded' });

    await expect(async () => {
      await page
        .getByRole('button', { name: 'Make my photos' })
        .first()
        .click();
      await expect(page.getByRole('dialog')).toBeVisible({ timeout: 1500 });
    }).toPass();
    await page.getByTestId('christmas-photo-input').setInputFiles({
      buffer: Buffer.from(
        'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
        'base64',
      ),
      mimeType: 'image/png',
      name: 'me.png',
    });
    await page.getByRole('button', { name: 'Pick my looks' }).click();
    // The 3-photo pack is chosen first, at $4.99.
    await expect(page.getByRole('radio', { name: /3 photos/ })).toBeChecked();
    await expect(page.getByText('$4.99').first()).toBeVisible();
    await page.getByRole('button', { name: /Continue/ }).click();
    // Pay stays off until there is an email.
    await expect(page.getByRole('button', { name: /^Pay / })).toBeDisabled();
    await page.getByLabel('Email for your photos').fill('buyer@example.com');
    await page.getByRole('button', { name: /^Pay / }).click();

    await expect(page).toHaveURL(/\/christmas\/thanks\?session_id=cs_1/);
    await expect(
      page.getByRole('heading', { name: 'Your photos are ready' }),
    ).toBeVisible();
    await expect(page.getByText('b***@example.com').first()).toBeVisible();
  });

  test('shows the photos appearing on the thank-you page while they are made', async ({
    page,
  }) => {
    await mockEventsApi(page, {
      session: {
        emailMasked: 'b***@example.com',
        photos: [
          {
            height: 1,
            lookKey: 'christmas-card',
            position: 0,
            status: 'ready',
            url: `${IMAGE}#1`,
            width: 1,
          },
          {
            height: 1,
            lookKey: 'christmas-card',
            position: 1,
            status: 'running',
            width: 1,
          },
          {
            height: 1,
            lookKey: 'christmas-card',
            position: 2,
            status: 'pending',
            width: 1,
          },
        ],
        status: 'generating',
      },
    });
    await page.goto('/christmas/thanks?session_id=cs_1', {
      waitUntil: 'domcontentloaded',
    });

    await expect(
      page.getByRole('heading', { name: 'Making your photos' }),
    ).toBeVisible();
    await expect(page.getByText('1 of 3 photos ready')).toBeVisible();
    await expect(page.getByText('Payment received')).toHaveCount(0);
    // The logo leads back to the Christmas page; the one way out to Genfeed is
    // the top bar button, and the footer carries Privacy and Terms.
    await expect(page.getByRole('link', { name: /home$/ })).toHaveAttribute(
      'href',
      '/christmas',
    );
    await expect(
      page.locator('header').getByRole('link', { name: 'Discover Genfeed' }),
    ).toHaveAttribute('href', /utm_source=event-christmas/);
    await expect(page.getByRole('link', { name: 'Terms' })).toHaveAttribute(
      'href',
      '/terms',
    );
  });

  test('keeps the photos page private and puts "Add more looks" first', async ({
    page,
  }) => {
    await mockEventsApi(page);
    await page.goto('/christmas/photos/tok_123', {
      waitUntil: 'domcontentloaded',
    });

    await expect(
      page.getByRole('heading', { name: 'Your Christmas photos' }),
    ).toBeVisible();
    await expect(
      page.getByRole('img', { name: 'Christmas card 1' }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Add more looks' }).first(),
    ).toBeVisible();
    await page.getByRole('img', { name: 'Christmas card 1' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      'content',
      /noindex/,
    );
    await expect(
      page.locator('header').getByRole('link', { name: 'Discover Genfeed' }),
    ).toHaveAttribute('href', /utm_source=event-christmas/);
    await expect(page.getByText('Keep them in Genfeed')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Terms' })).toHaveAttribute(
      'href',
      '/terms',
    );
  });

  test('lets a buyer retry a failed photo for free from the photos page', async ({
    page,
  }) => {
    await mockEventsApi(page, {
      order: order({
        looks: [
          {
            failed: [{ canRegenerate: true, id: 'img-1', kind: 'unknown' }],
            images: [],
            key: 'christmas-card',
            label: 'Christmas card',
          },
        ],
        photoCount: 0,
        status: 'ready',
      }),
    });
    let retried = '';
    await page.route(
      '**/public/events/orders/*/images/*/regenerate',
      (route) => {
        retried = route.request().url();
        return route.fulfill({ status: 204 });
      },
    );
    await page.goto('/christmas/photos/tok_123', {
      waitUntil: 'domcontentloaded',
    });

    await expect(page.getByText('Not every photo came out')).toBeVisible();
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect.poll(() => retried).toContain('/images/img-1/regenerate');
  });

  test('says the link has ended for an unknown order', async ({ page }) => {
    await mockEventsApi(page, { order: 404 });
    await page.goto('/christmas/photos/nope', {
      waitUntil: 'domcontentloaded',
    });

    await expect(
      page.getByRole('heading', { name: 'This link has ended' }),
    ).toBeVisible();
  });

  test('sends the link again without saying whether an order exists', async ({
    page,
  }) => {
    await mockEventsApi(page);
    await page.goto('/christmas', { waitUntil: 'domcontentloaded' });

    // The click can land before the page has hydrated: retry until it opens.
    await expect(async () => {
      await page
        .getByRole('button', { name: 'Already bought? Get your link again' })
        .click();
      await expect(page.getByRole('dialog')).toBeVisible({ timeout: 1500 });
    }).toPass();
    await page.getByLabel('Email').fill('buyer@example.com');
    await page.getByRole('button', { name: 'Send my link' }).click();

    await expect(
      page.getByText('If we find a purchase, the link is on its way.'),
    ).toBeVisible();
  });
});
