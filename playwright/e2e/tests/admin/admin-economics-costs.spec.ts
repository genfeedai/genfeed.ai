import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { createPlaywrightMockApiRoutePattern } from '../../config/environment';
import { expect, test } from '../../fixtures/auth.fixture';

/**
 * Admin costs report: KPI tiles carry a value and a label only, and the
 * generation cost is averaged over generations that had a known price.
 */
test.describe('Admin economics costs', () => {
  test.setTimeout(90_000);

  test('shows cost per generation without explanatory sentences in the tiles', async ({
    adminPage: page,
  }) => {
    await page.route(
      createPlaywrightMockApiRoutePattern('admin/economics/costs(?:\\?.*)?$'),
      async (route) => {
        await route.fulfill({
          json: {
            data: {
              attributes: {
                daily: [],
                from: '2026-10-03',
                mediaCategories: [
                  {
                    category: 'IMAGE',
                    costPerGenerationUsd: 0.25,
                    costUsd: 0.5,
                    generations: 3,
                    pricedGenerations: 2,
                  },
                  {
                    category: 'VIDEO',
                    costPerGenerationUsd: null,
                    costUsd: 0,
                    generations: 1,
                    pricedGenerations: 0,
                  },
                ],
                models: [],
                to: '2026-11-02',
                totals: {
                  byokCalls: 3,
                  costPerGenerationUsd: 0.25,
                  generationCreditValueUsd: 1.5,
                  llmCalls: 5,
                  llmCostPerCompletionUsd: 0.25,
                  llmCostUsd: 1.5,
                  marginPerGenerationUsd: 0.33,
                  mediaChargedGenerations: 3,
                  mediaCostUsd: 0.5,
                  mediaGenerations: 4,
                  mediaPricedGenerations: 2,
                  nonByokCalls: 6,
                  providerCostUsd: 2,
                  topModelsCostSharePercent: 100,
                  unpricedCalls: 2,
                  unpricedSharePercent: 33.3,
                },
              },
              id: 'mock-economics-costs',
              type: 'economics-costs-report',
            },
          },
        });
      },
    );

    await page.goto(APP_ROUTES.ADMIN.ECONOMICS.COSTS, {
      waitUntil: 'domcontentloaded',
    });

    const tile = page
      .getByTestId('metric-card')
      .filter({ hasText: 'Cost per generation' });
    await expect(tile).toContainText('$0.25', { timeout: 60_000 });
    await expect(
      page
        .getByTestId('metric-card')
        .filter({ hasText: 'Margin per generation' }),
    ).toContainText('$0.33');
    await expect(
      page.getByTestId('metric-card').filter({ hasText: 'Unpriced calls' }),
    ).toContainText('2');
    await expect(
      page
        .getByTestId('metric-card')
        .filter({ hasText: 'LLM cost per completion' }),
    ).toContainText('$0.25');
    await expect(
      page
        .getByTestId('metric-card')
        .filter({ hasText: 'Cost share of top 3 models' }),
    ).toContainText('100.0%');
    await expect(
      page
        .getByTestId('metric-card')
        .filter({ hasText: 'Unpriced share of calls' }),
    ).toContainText('33.3%');
    await expect(page.getByText(/BYOK calls are free/)).toHaveCount(0);
    await expect(page.getByRole('row', { name: /VIDEO/ })).toContainText('-');
  });

  test('shows the report period in the page controls, not in a Filters menu', async ({
    adminPage: page,
  }) => {
    await page.goto(APP_ROUTES.ADMIN.ECONOMICS.COSTS);

    await expect(
      page.getByRole('combobox', { name: 'Report period' }),
    ).toContainText('Last 30 days');
    await expect(page.getByRole('button', { name: /^Filters/ })).toHaveCount(0);
  });
});

test('shows platform balances below KPIs and refreshes both reports together', async ({
  adminPage: page,
}) => {
  let cost = 187.75;
  await page.route(
    createPlaywrightMockApiRoutePattern('admin/economics/costs(?:\\?.*)?$'),
    async (route) =>
      route.fulfill({
        json: {
          data: {
            type: 'economics-costs-report',
            id: 'mock-costs',
            attributes: {
              from: '2026-10-04',
              to: '2026-11-02',
              models: [],
              mediaCategories: [],
              daily: [],
              totals: {
                providerCostUsd: cost,
                llmCostUsd: 32.5,
                mediaCostUsd: 155.25,
                mediaGenerations: 150,
                costPerGenerationUsd: 1.04,
                marginPerGenerationUsd: 0.91,
                llmCostPerCompletionUsd: 0.0625,
                topModelsCostSharePercent: 79.4,
                unpricedSharePercent: 0,
                unpricedCalls: 0,
              },
            },
          },
        },
      }),
  );
  const checkedAt = '2026-11-02T10:42:00.000Z';
  await page.route(
    createPlaywrightMockApiRoutePattern(
      'admin/economics/provider-balances(?:\\?.*)?$',
    ),
    async (route) => {
      const refreshed =
        new URL(route.request().url()).searchParams.get('refresh') === 'true';
      const common = {
        checkedAt,
        lastSuccessAt: '2026-11-02T10:24:00.000Z',
        lastRefusalAt: null,
        estimatedSpendUsd: null,
        balance: null,
        unit: null,
      };
      const providers = [
        {
          ...common,
          name: 'fal.ai',
          provider: 'fal',
          balance: refreshed ? 52.4 : 2.4,
          unit: 'USD',
          status: refreshed ? 'ok' : 'low',
          reason: refreshed ? 'Balance above threshold' : 'At or below 10 USD',
          estimatedSpendUsd: 125.8,
        },
        {
          ...common,
          name: 'Replicate',
          provider: 'replicate',
          status: refreshed ? 'unavailable' : 'out-of-credit',
          lastSuccessAt: refreshed
            ? common.lastSuccessAt
            : '2026-10-31T12:06:00.000Z',
          reason: refreshed
            ? 'Balance not available from Replicate'
            : 'Balance not available from Replicate. Credit refusal with no later successful job.',
          estimatedSpendUsd: 21.75,
          lastRefusalAt: '2026-11-01T04:12:00.000Z',
        },
        {
          ...common,
          name: 'X',
          provider: 'twitter',
          balance: 3.75,
          unit: 'USD',
          status: 'low',
          reason: 'At or below 5 USD',
          lastSuccessAt: null,
        },
        {
          ...common,
          name: 'HeyGen',
          provider: 'heygen',
          balance: 0,
          unit: 'credits',
          status: 'out-of-credit',
          reason: 'No remaining balance',
          estimatedSpendUsd: 35.5,
        },
        {
          ...common,
          name: 'ElevenLabs',
          provider: 'elevenlabs',
          balance: 12600,
          unit: 'characters',
          status: 'ok',
          reason: 'Balance above threshold',
          estimatedSpendUsd: 4.7,
        },
        {
          ...common,
          name: 'OpenRouter',
          provider: 'openrouter',
          status: 'error',
          reason:
            'Key rejected. Check account credits access (may require a management key).',
          lastSuccessAt: null,
        },
        ...[
          ['beatapi', 'BeatAPI', 54.1, 'USD'],
          ['crun', 'Crun', 80, 'credits'],
          ['hedra', 'Hedra', 26, 'USD'],
          ['leonardoai', 'Leonardo.Ai', 2340, 'tokens'],
          ['mureka', 'Mureka', 11.7, 'USD'],
          ['twilio', 'Twilio', 27.45, 'EUR'],
        ].map(([provider, name, balance, unit]) => ({
          ...common,
          provider,
          name,
          balance,
          unit,
          status: provider === 'crun' ? 'low' : 'ok',
          reason:
            provider === 'crun'
              ? 'At or below 100 credits'
              : 'Balance above threshold',
        })),
        ...[
          ['anthropic', 'Anthropic'],
          ['apify', 'Apify'],
          ['argil', 'Argil'],
          ['fliq', 'Fliq'],
          ['giphy', 'GIPHY'],
          ['higgsfield', 'Higgsfield'],
          ['klingai', 'Kling AI'],
          ['newsapi', 'News API'],
          ['openai', 'OpenAI'],
          ['opuspro', 'OpusClip'],
          ['typesafe', 'TypeSafe Jev'],
        ].map(([provider, name]) => ({
          ...common,
          provider,
          name,
          lastSuccessAt: null,
          status: 'unavailable',
          reason: `Balance not available from ${name}`,
        })),
      ];
      await route.fulfill({
        json: {
          data: {
            id: 'platform',
            type: 'provider-balance-report',
            attributes: { providers },
          },
        },
      });
    },
  );
  await page.goto(APP_ROUTES.ADMIN.ECONOMICS.COSTS, {
    waitUntil: 'domcontentloaded',
  });
  const table = page.getByRole('table', { name: 'Platform provider balances' });
  await expect(table).toContainText('$2.40');
  await expect(
    table.getByRole('link', { name: 'Open X billing' }),
  ).toHaveAttribute('href', 'https://console.x.com');
  await expect(table).toContainText('$3.75');
  await expect(table).toContainText('12,600 characters');
  await expect(table).toContainText('0 credits');
  const kpis = page.getByTestId('metric-card-grid');
  await expect(kpis).toContainText('$187.75');
  expect(
    await kpis.evaluate((el) => el.getBoundingClientRect().y),
  ).toBeLessThan(await table.evaluate((el) => el.getBoundingClientRect().y));
  await expect(table.getByRole('columnheader')).toHaveText([
    'Provider',
    'Remaining',
    'Status',
  ]);
  await expect(table.getByRole('columnheader').first()).toHaveCSS(
    'text-transform',
    'none',
  );
  await expect(table.getByRole('row')).toHaveCount(13);
  await expect(table.getByRole('row').nth(1)).toContainText('Replicate');
  await expect(table.getByRole('row').nth(2)).toContainText('HeyGen');
  await expect(table.getByRole('row').nth(6)).toContainText('OpenRouter');
  await expect(table).not.toContainText('Balance above threshold');
  await expect(table.getByRole('row').nth(1)).toContainText(
    'Refused for credit since Nov 1, 04:12 UTC',
  );
  await expect(
    table.getByRole('link', { name: 'Open fal.ai billing' }),
  ).toHaveAttribute('href', 'https://fal.ai/dashboard/billing');
  await table.getByRole('button', { name: 'Replicate details' }).click();
  const details = page.getByRole('dialog');
  await expect(details).toContainText('Balance not available from Replicate');
  await expect(details).toContainText('$21.75');
  await expect(details).toContainText('Nov 1');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 375, height: 812 });
  await expect
    .poll(() =>
      table.evaluate(
        (el) => el.scrollWidth <= (el.parentElement?.clientWidth ?? 0),
      ),
    )
    .toBe(true);
  await page.setViewportSize({ width: 1440, height: 960 });
  await expect(page.getByRole('button', { name: /^Refresh/ })).toHaveCount(1);
  cost = 192.5;
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(table).toContainText('$52.40');
  await expect(kpis).toContainText('$192.50');
  await expect(table).not.toContainText('Replicate');
  const more = page.getByRole('button', { name: 'Balance not available (12)' });
  await more.click();
  const unavailable = page.getByRole('table', {
    name: 'Balance not available (12)',
  });
  await expect(unavailable.getByRole('row')).toHaveCount(13);
  await expect(unavailable).toContainText('Replicate');
});
