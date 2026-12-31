import path from 'node:path';
import { brandPath } from '@e2e/utils/app-chrome';
import { IngredientCategory, VoiceProvider } from '@genfeedai/contracts';
import type {
  AdMultiplierRun,
  AdMultiplierSelection,
  AdMultiplierVersion,
} from '@genfeedai/contracts/api-types/contracts/ad-multiplier-run.contract';
import { APP_ROUTES, MODEL_KEYS } from '@genfeedai/contracts/constants';
import type { Locator, Page } from '@playwright/test';
import { mockActiveSubscription } from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { expectNoErrorOverlay } from '../../utils/route-assertions';

/**
 * Multiply on a selected Library video: people and languages are picked, the
 * price is shown before anything starts, and the versions are compared with
 * the original. Every endpoint is mocked; nothing is generated.
 *
 * @module library-video-multiply.spec
 */

const VIDEO_ID = 'multiply-original-e2e';
const MAYA_IMAGE_ID = 'multiply-maya-e2e';
const JONAS_IMAGE_ID = 'multiply-jonas-e2e';
const MAYA_VOICE_ID = 'multiply-maya-voice-e2e';
const RUN_ID = 'multiply-run-e2e';
const NEW_AVATAR_CREDITS = 284;
const NOW = '2026-12-28T10:00:00.000Z';
const VIDEO_FIXTURE = path.join(
  process.cwd(),
  'playwright/e2e/fixtures/media/studio-clip.mp4',
);
const PORTRAIT_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><rect width="9" height="9" fill="#456"/><circle cx="4.5" cy="3.4" r="1.6" fill="#ca9"/><path d="M1.5 9a3 3 0 0 1 6 0z" fill="#ddd"/></svg>';

function ingredient(
  id: string,
  category: IngredientCategory,
  label: string,
  duration = 15,
): Record<string, unknown> {
  const isVideo = category === IngredientCategory.VIDEO;
  return {
    attributes: {
      brandId: 'brand-1',
      category,
      cdnUrl: `https://cdn.genfeed.ai/mock/${id}.${isVideo ? 'mp4' : 'png'}`,
      createdAt: NOW,
      height: 1280,
      language: isVideo ? 'en' : undefined,
      metadata: {
        duration,
        height: 1280,
        label,
        model: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
        width: 720,
      },
      metadataLabel: label,
      organizationId: 'mock-org-id-e2e-test',
      scope: 'USER',
      status: 'GENERATED',
      width: 720,
    },
    id,
    type: 'ingredients',
  };
}

const INGREDIENTS = new Map(
  [
    ingredient(VIDEO_ID, IngredientCategory.VIDEO, 'Morning routine, v3'),
    ingredient(MAYA_IMAGE_ID, IngredientCategory.IMAGE, 'Maya'),
    ingredient(JONAS_IMAGE_ID, IngredientCategory.IMAGE, 'Jonas'),
  ].map((resource) => [String(resource.id), resource]),
);

function planVersions(selection: AdMultiplierSelection) {
  const looks = [
    ...(selection.hasOriginalPerson ? ['original'] : []),
    ...selection.avatars.map(({ imageId }) => imageId),
  ];
  return looks.flatMap((lookId) => [
    ...(lookId === 'original'
      ? []
      : [
          {
            billingMode: 'platform' as const,
            credits: NEW_AVATAR_CREDITS,
            kind: 'edit' as const,
            language: null,
            lookId,
          },
        ]),
    ...selection.languages.map((language) => ({
      billingMode: 'byok' as const,
      credits: 0,
      kind: 'translation' as const,
      language,
      lookId,
    })),
  ]);
}

const MODEL = {
  modelKey: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
  reason: 'same_as_original' as const,
  resolution: '720p',
};

/** The last version fails, the one before it is still being made. */
function toRun(selection: AdMultiplierSelection): AdMultiplierRun {
  const planned = planVersions(selection);
  return {
    brandId: 'brand-1',
    createdAt: NOW,
    id: RUN_ID,
    model: MODEL,
    organizationId: 'mock-org-id-e2e-test',
    selection,
    updatedAt: NOW,
    versions: planned.map((plan, index): AdMultiplierVersion => {
      const fromEnd = planned.length - 1 - index;
      const state =
        fromEnd === 0 ? 'failed' : fromEnd === 1 ? 'submitted' : 'ready';
      return {
        ...plan,
        billing:
          state === 'ready'
            ? 'settled'
            : state === 'failed'
              ? 'released'
              : 'reserved',
        id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
        isKept: false,
        state,
        updatedAt: NOW,
        ...(state === 'ready' ? { assetId: `multiply-version-${index}` } : {}),
      };
    }),
  };
}

async function mockMultiplier(
  page: Page,
  isConnected = true,
  original = INGREDIENTS.get(VIDEO_ID),
) {
  const quotes: AdMultiplierSelection[] = [];
  const starts: { inputHash: string; selection: AdMultiplierSelection }[] = [];
  const keeps: unknown[] = [];
  let run: AdMultiplierRun | null = null;
  const document = (value: AdMultiplierRun) => ({
    attributes: value,
    id: value.id,
    type: 'ad-multiplier-runs',
  });

  await page.route('**/cdn.genfeed.ai/mock/**', async (route) => {
    await (route.request().url().includes('.mp4')
      ? route.fulfill({ contentType: 'video/mp4', path: VIDEO_FIXTURE })
      : route.fulfill({ body: PORTRAIT_SVG, contentType: 'image/svg+xml' }));
  });
  await page.route('**/_next/image**', (route) =>
    route.fulfill({ body: PORTRAIT_SVG, contentType: 'image/svg+xml' }),
  );

  await page.route('**/v1/ingredients**', async (route) => {
    const url = new URL(route.request().url());
    if (
      route.request().method() !== 'GET' ||
      !/\/ingredients(\/batch)?$/.test(url.pathname)
    ) {
      await route.fallback();
      return;
    }
    const query = decodeURIComponent(url.search);
    const versions = (run?.versions ?? []).flatMap(({ assetId, language }) =>
      assetId
        ? ingredient(
            assetId,
            IngredientCategory.VIDEO,
            `Version ${language ?? 'en'}`,
          )
        : [],
    );
    const asked = [...INGREDIENTS.values(), ...versions]
      .filter(({ id }) => query.includes(String(id)))
      .map((resource) => (resource.id === VIDEO_ID ? original : resource));
    const data = asked.length > 0 ? asked : [original];
    await route.fulfill({
      json: { data, meta: { page: 1, pageSize: 100, totalCount: data.length } },
    });
  });

  await page.route('**/v1/personas**', async (route) => {
    await route.fulfill({
      json: {
        data: [
          {
            attributes: {
              avatarIngredientId: MAYA_IMAGE_ID,
              label: 'Maya',
              referenceIngredientIds: [MAYA_IMAGE_ID],
              voiceIngredientId: MAYA_VOICE_ID,
            },
            id: 'persona-maya',
            type: 'personas',
          },
          {
            attributes: {
              avatarIngredientId: JONAS_IMAGE_ID,
              label: 'Jonas',
              referenceIngredientIds: [JONAS_IMAGE_ID],
            },
            id: 'persona-jonas',
            type: 'personas',
          },
        ],
        meta: { page: 1, pageSize: 100, totalCount: 2 },
      },
    });
  });

  await page.route('**/v1/voices**', async (route) => {
    await route.fulfill({
      json: {
        data: [
          {
            attributes: {
              brandId: 'brand-1',
              category: IngredientCategory.VOICE,
              externalVoiceId: 'external-maya',
              isCloned: true,
              metadata: { label: 'Maya, warm' },
              provider: VoiceProvider.ELEVENLABS,
              status: 'GENERATED',
            },
            id: MAYA_VOICE_ID,
            type: 'voices',
          },
        ],
        meta: { page: 1, pageSize: 100, totalCount: 1 },
      },
    });
  });

  await page.route('**/v1/brands/*/ad-multiplier-runs**', async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname.endsWith('/accounts')) {
      await route.fulfill({
        json: { hasElevenLabs: isConnected, hasHeyGen: isConnected },
      });
      return;
    }
    if (request.method() === 'GET') {
      await route.fulfill({ json: { data: run ? [document(run)] : [] } });
      return;
    }
    const body = request.postDataJSON();
    if (pathname.endsWith('/quote')) {
      quotes.push(body);
      const versions = planVersions(body);
      await route.fulfill({
        json: {
          inputHash: 'a'.repeat(64),
          model: body.avatars.length > 0 ? MODEL : null,
          total: versions.reduce((sum, { credits }) => sum + credits, 0),
          versions,
        },
      });
      return;
    }
    if (pathname.endsWith('/ad-multiplier-runs')) {
      starts.push(body);
      run = toRun(body.selection);
    }
    if (pathname.endsWith('/keep') && run) {
      keeps.push(body);
      run = {
        ...run,
        versions: run.versions.map((version) =>
          pathname.includes(version.id)
            ? { ...version, isKept: body.isKept }
            : version,
        ),
      };
    }
    await route.fulfill({ json: { data: run ? document(run) : null } });
  });

  return { keeps, quotes, starts };
}

async function openMultiply(page: Page): Promise<Locator> {
  await page.goto(
    `${brandPath(APP_ROUTES.LIBRARY.VIDEOS)}&view=grid&selected=${VIDEO_ID}`,
    { waitUntil: 'domcontentloaded' },
  );
  const rail = page.getByRole('complementary').filter({
    has: page.getByTestId('header-embedded-actions'),
  });
  await rail
    .getByTestId('header-embedded-actions')
    .getByRole('button', { name: 'More' })
    .click();
  const transform = page.getByRole('menuitem', {
    exact: true,
    name: 'Transform',
  });
  await transform.focus();
  await transform.press('ArrowRight');
  await page.getByRole('menuitem', { exact: true, name: 'Multiply' }).click();
  return page.getByRole('dialog');
}

test.describe('Library video — Multiply', () => {
  test.setTimeout(120_000);

  test.beforeEach(async ({ authenticatedPage: page }) => {
    await page.setViewportSize({ height: 960, width: 1440 });
    await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
  });

  test('prices people and languages before it starts them, then compares', async ({
    authenticatedPage: page,
  }) => {
    const { keeps, starts } = await mockMultiplier(page);
    const dialog = await openMultiply(page);

    await expect(
      dialog.getByText(
        'Avatars and changes need a video of 3 to 30 seconds, at least 700 pixels on each side.',
      ),
    ).toBeVisible();
    // Nothing is picked, so there is nothing to price or start.
    await expect(
      dialog.getByRole('button', { name: /^Generate/ }),
    ).toBeDisabled();

    await dialog.getByRole('button', { exact: true, name: 'Maya' }).click();
    await dialog.getByRole('button', { exact: true, name: 'Jonas' }).click();
    await expect(
      dialog.getByRole('button', { name: 'Voice of Maya: Maya, warm' }),
    ).toBeVisible();
    await expect(
      dialog.getByRole('button', { name: 'Voice of Jonas: Original voice' }),
    ).toBeVisible();
    await dialog.getByRole('checkbox', { name: 'Spanish' }).click();
    await dialog.getByRole('checkbox', { name: 'German' }).click();

    await expect(
      dialog.getByText('8 versions, 568 credits at most'),
    ).toBeVisible();
    await expect(dialog.getByText('2 new avatars × 284.')).toBeVisible();
    await expect(
      dialog.getByText(
        'Languages and new voices are billed by your own HeyGen and ElevenLabs accounts.',
      ),
    ).toBeVisible();
    await expect(
      dialog.getByText('Kling 4.0 Flash, 720p. Same as the original.'),
    ).toBeVisible();
    expect(starts).toEqual([]);

    await dialog.getByRole('button', { name: 'Generate 8 versions' }).click();
    await expect(
      dialog.getByRole('heading', { name: 'Versions of Morning routine, v3' }),
    ).toBeVisible();
    expect(starts).toHaveLength(1);
    expect(starts[0]?.selection).toEqual({
      avatars: [
        { imageId: MAYA_IMAGE_ID, voiceId: MAYA_VOICE_ID },
        { imageId: JONAS_IMAGE_ID },
      ],
      changes: [],
      hasOriginalPerson: true,
      languages: ['es', 'de'],
      sourceVideoId: VIDEO_ID,
    });

    await expect(dialog.getByText('6 of 8 ready')).toBeVisible();
    await expect(dialog.getByText('Not charged')).toBeVisible();
    const mayaSpanish = dialog
      .getByRole('region', { name: 'Maya' })
      .getByRole('radio', { name: /Spanish/ });
    await mayaSpanish.click();
    await expect(dialog.getByText('Maya · Spanish')).toBeVisible();
    await dialog.getByRole('button', { exact: true, name: 'Keep' }).click();
    await expect(mayaSpanish).toContainText('Kept');
    expect(keeps).toEqual([{ isKept: true }]);
    await expectNoErrorOverlay(page);
  });

  test('shows the sum behind avatars and languages paid in credits', async ({
    authenticatedPage: page,
  }, testInfo) => {
    await mockMultiplier(page);
    await page.route('**/ad-multiplier-runs/quote', (route) =>
      route.fulfill({
        json: {
          inputHash: 'a'.repeat(64),
          model: MODEL,
          total: 400,
          versions: [
            {
              billingMode: 'platform',
              credits: NEW_AVATAR_CREDITS,
              kind: 'edit',
              language: null,
              lookId: MAYA_IMAGE_ID,
            },
            ...['original', MAYA_IMAGE_ID].map((lookId) => ({
              billingMode: 'platform',
              credits: 58,
              kind: 'translation',
              language: 'es',
              lookId,
            })),
          ],
        },
      }),
    );
    const dialog = await openMultiply(page);
    await dialog.getByRole('button', { exact: true, name: 'Maya' }).click();
    await dialog.getByRole('checkbox', { name: 'Spanish' }).click();

    await expect(
      dialog.getByText('3 versions, 400 credits at most'),
    ).toBeVisible();
    await expect(
      dialog.getByText('1 new avatar × 284 + 2 language versions × 58.'),
    ).toBeVisible();
    await testInfo.attach('multiply-price-sum', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('offers new avatars, and a way to connect, without an account', async ({
    authenticatedPage: page,
  }) => {
    const { starts } = await mockMultiplier(page, false);
    const dialog = await openMultiply(page);
    const languages = dialog.getByRole('region', { name: 'Languages' });
    const voices = dialog.getByRole('region', { name: 'Voices' });

    await expect(
      languages.getByText('Languages run on your own HeyGen account.'),
    ).toBeVisible();
    await expect(
      languages.getByRole('checkbox', { name: 'Spanish' }),
    ).toBeDisabled();
    const connect = languages.getByRole('link', {
      name: 'Connect your account',
    });
    await expect(connect).toHaveAttribute('href', /integrations/);
    await expect(connect).toHaveAttribute('target', '_blank');

    await dialog.getByRole('button', { exact: true, name: 'Maya' }).click();
    await expect(
      voices.getByRole('button', { name: 'Voice of Maya: Original voice' }),
    ).toBeVisible();
    await expect(
      voices.getByRole('link', { name: 'Connect your account' }),
    ).toBeVisible();
    await dialog.getByRole('button', { name: 'Generate 1 version' }).click();
    await expect.poll(() => starts.length).toBe(1);
    expect(starts[0]?.selection.avatars).toEqual([{ imageId: MAYA_IMAGE_ID }]);
    expect(starts[0]?.selection.languages).toEqual([]);
  });

  test('states the limits, and why this video is outside them', async ({
    authenticatedPage: page,
  }) => {
    const { quotes } = await mockMultiplier(
      page,
      true,
      ingredient(VIDEO_ID, IngredientCategory.VIDEO, 'Long interview', 45),
    );
    const dialog = await openMultiply(page);
    const reason =
      'This video is 45 seconds long. Avatars and changes need 3 to 30 seconds. Trim it or pick another video.';
    await expect(dialog.getByText(reason)).toHaveCount(1);

    await dialog.getByRole('button', { exact: true, name: 'Maya' }).click();
    // At the top, and beside the button it keeps off.
    await expect(dialog.getByRole('alert')).toHaveText([reason, reason]);
    await expect(
      dialog.getByRole('button', { name: /^Generate/ }),
    ).toBeDisabled();

    // A language keeps the footage, so it is still priced.
    await dialog.getByRole('button', { exact: true, name: 'Maya' }).click();
    await dialog.getByRole('checkbox', { name: 'Spanish' }).click();
    await expect(
      dialog.getByRole('button', { name: 'Generate 1 version' }),
    ).toBeEnabled();
    expect(quotes.map(({ avatars }) => avatars)).toEqual([[]]);
  });

  test('refuses more versions than one run makes', async ({
    authenticatedPage: page,
  }) => {
    await mockMultiplier(page);
    const dialog = await openMultiply(page);
    await dialog.getByRole('button', { exact: true, name: 'Maya' }).click();
    await dialog.getByRole('button', { exact: true, name: 'Jonas' }).click();
    for (const name of ['Spanish', 'German', 'French', 'Italian'])
      await dialog.getByRole('checkbox', { name }).click();

    await expect(
      dialog.getByText(
        'One run makes at most 12 versions. This selection makes 14.',
      ),
    ).toBeVisible();
    await expect(
      dialog.getByRole('button', { name: /^Generate/ }),
    ).toBeDisabled();
  });
});
