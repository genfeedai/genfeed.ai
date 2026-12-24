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

test('shows platform credits in their own units and refreshes independently of spend', async ({
  adminPage: page,
}) => {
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
          billingUrl: 'https://fal.ai/dashboard/billing',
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
          billingUrl: 'https://replicate.com/account/billing',
          status: 'unavailable',
          reason: 'Balance not available from Replicate',
          estimatedSpendUsd: 21.75,
          lastRefusalAt: '2026-11-01T04:12:00.000Z',
        },
        {
          ...common,
          name: 'HeyGen',
          provider: 'heygen',
          billingUrl: 'https://platform.heygen.com/billing',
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
          billingUrl: 'https://elevenlabs.io/app/subscription',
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
          billingUrl: 'https://openrouter.ai/settings/credits',
          status: 'error',
          reason:
            'Key rejected. Check account credits access (may require a management key).',
          lastSuccessAt: null,
        },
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
  await expect(table).toContainText('12,600 characters');
  await expect(table).toContainText('0 credits');
  await expect(table).toContainText('Balance not available from Replicate');
  await expect(table.getByRole('row', { name: /Replicate/ })).toContainText(
    '$21.75',
  );
  await expect(
    table.getByRole('link', { name: 'Open fal.ai billing' }),
  ).toHaveAttribute('href', 'https://fal.ai/dashboard/billing');
  await page.getByRole('button', { name: 'Refresh provider balances' }).click();
  await expect(table).toContainText('$52.40');
});
