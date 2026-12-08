import { ContentRunStatus } from '@genfeedai/contracts';
import {
  BrandRemixOrganicPlatform,
  type BrandRemixRunSummary,
  type BrandRemixRunView,
} from '@genfeedai/contracts/api-types/contracts';
import type { Route } from '@playwright/test';
import { expect, test } from '../../fixtures/auth.fixture';
import { expectEmptyProjectLayout } from '../../utils/agent-output-layout';

const BRAND_BASE = '/test-org/brand-1';
const FIXED_TIME = '2026-09-20T10:00:00.000Z';
const RUN_ID = 'run-storyboard-1';
const TITLE = 'TikTok workflow proof clip';

const savedRun: BrandRemixRunView = {
  brand: { contextMode: 'brand', id: 'brand-1', name: 'Northstar' },
  brandId: 'brand-1',
  concept: {
    savedAt: FIXED_TIME,
    storyboard: [
      { durationSeconds: 5, ordinal: 1, visualIntent: 'Open on the proof.' },
      { durationSeconds: 7, ordinal: 2, visualIntent: 'Reveal the product.' },
    ],
  },
  contract: 'brand-remix-run',
  createdAt: FIXED_TIME,
  draft: {
    fidelityMode: 'guided',
    identity: {},
    intent: { objective: 'Create an original TikTok execution for Northstar.' },
    output: { aspectRatio: '9:16', count: 1, kind: 'image' },
    references: [],
    reviewRequired: true,
    target: { kind: 'organic', platform: BrandRemixOrganicPlatform.TIKTOK },
  },
  id: RUN_ID,
  phase: 'prefilled',
  readiness: { issues: [], state: 'ready' },
  recipeVersion: 1,
  revision: 1,
  sourceSnapshot: {
    capturedAt: FIXED_TIME,
    evidence: ['Strong proof-led structure'],
    metrics: { engagementRate: 8.4 },
    pattern: { hook: 'Outcome-led relevance hook.' },
    platform: BrandRemixOrganicPlatform.TIKTOK,
    selector: {
      kind: 'trend_reference',
      sourceReferenceId: 'tiktok-reference-1',
      trendId: 'tiktok-trend-1',
    },
    sourceId: 'tiktok-reference-1',
    title: TITLE,
  },
  status: ContentRunStatus.PENDING,
  updatedAt: FIXED_TIME,
  version: 1,
};

const summary: BrandRemixRunSummary = {
  brandId: 'brand-1',
  createdAt: FIXED_TIME,
  id: RUN_ID,
  outputKind: 'image',
  phase: 'prefilled',
  runtimeSeconds: 12,
  shotCount: 2,
  sourceKind: 'remix_discovery',
  title: TITLE,
  updatedAt: FIXED_TIME,
};

async function fulfillJson(route: Route, body: unknown): Promise<void> {
  await route.fulfill({
    body: JSON.stringify(body),
    contentType: 'application/json',
    status: 200,
  });
}

function runDocument(run: BrandRemixRunView) {
  const { id, ...attributes } = run;
  return { data: { attributes, id, type: 'content-run' } };
}

test.describe('Storyboard runs', () => {
  test.beforeEach(async ({ authenticatedPage: page }) => {
    await page.route(
      /\/brands\/brand-1\/storyboard-runs(?:\/[^/?]+)?(?:\?.*)?$/,
      async (route) => {
        if (
          new URL(route.request().url()).pathname.endsWith('/storyboard-runs')
        )
          await fulfillJson(route, { data: [] });
        else
          await route.fulfill({
            status: 404,
            contentType: 'application/json',
            body: JSON.stringify({
              errors: [
                { status: '404', title: 'Not found', detail: 'Run not found.' },
              ],
            }),
          });
      },
    );
  });
  test('lists a saved run, opens it and restores its latest revision after reload', async ({
    authenticatedPage: page,
  }) => {
    let current = savedRun;
    let revisedObjective: string | undefined;
    let listReads = 0;

    await page.route(
      /\/brands\/brand-1\/content-runs\/remixes(?:\?.*)?$/,
      async (route) => {
        if (route.request().method() !== 'GET') {
          await route.fallback();
          return;
        }
        listReads += 1;
        const { id, ...attributes } = summary;
        await fulfillJson(route, {
          data: [{ attributes, id, type: 'brand-remix-run-summaries' }],
        });
      },
    );
    await page.route(`**/content-runs/${RUN_ID}/remix`, async (route) => {
      if (route.request().method() === 'PATCH') {
        const body = route.request().postDataJSON() as {
          edits: { intent?: { objective?: string } };
        };
        revisedObjective = body.edits.intent?.objective;
        current = {
          ...current,
          draft: {
            ...current.draft,
            intent: {
              ...current.draft.intent,
              objective: revisedObjective ?? current.draft.intent.objective,
            },
          },
          revision: current.revision + 1,
        };
      }
      await fulfillJson(route, runDocument(current));
    });
    await page.route(`**/content-runs/${RUN_ID}/remix/start`, async (route) => {
      current = { ...current, phase: 'ready_for_review' };
      await fulfillJson(route, runDocument(current));
    });

    await page.goto(`${BRAND_BASE}/storyboard`);

    const row = page
      .getByTestId('storyboard-run-row')
      .filter({ hasText: TITLE });
    await expect(row.first()).toContainText('Remix · Discovery');
    await expect(row.first()).toContainText('2 shots');
    await expect(row.first()).toContainText('12s');

    // Refresh sits in the header and reloads the run list.
    const readsBeforeRefresh = listReads;
    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect.poll(() => listReads).toBeGreaterThan(readsBeforeRefresh);

    // The row is the link.
    await row.first().click();

    await expect(page).toHaveURL(new RegExp(`/storyboard/${RUN_ID}$`));
    const recipe = page.getByRole('region', { name: 'Run recipe' });
    await expect(recipe).toBeVisible();
    await expect(page.getByRole('region', { name: 'Remix run' })).toBeVisible();

    const objective = recipe.getByRole('textbox', { name: 'Objective' });
    await objective.fill('Lead with the customer proof, then the product.');
    await recipe.getByRole('button', { name: 'Generate' }).click();
    await expect
      .poll(() => revisedObjective)
      .toBe('Lead with the customer proof, then the product.');

    await page.reload();
    await expect(
      page
        .getByRole('region', { name: 'Run recipe' })
        .getByRole('textbox', { name: 'Objective' }),
    ).toHaveValue('Lead with the customer proof, then the product.');
  });

  test('leads an empty brand to the prompt alone', async ({
    authenticatedPage: page,
  }) => {
    await page.route(
      /\/brands\/brand-1\/content-runs\/remixes(?:\?.*)?$/,
      async (route) => {
        await fulfillJson(route, { data: [] });
      },
    );

    await page.goto(`${BRAND_BASE}/storyboard`);

    // An empty brand lands on the one workspace: the prompt and its starter
    // cards at full width while there are no runs. No separate hero,
    // preset shelf or /new page.
    await expect(
      page.getByRole('heading', { name: 'Start a storyboard' }),
    ).toBeVisible();
    await expect(page.getByLabel('Brief', { exact: true })).toBeVisible();
    await expectEmptyProjectLayout(page);
    await expect(page.getByTestId('storyboard-onboarding')).toHaveCount(0);
    await expect(
      page.getByRole('link', { name: 'New storyboard' }),
    ).toHaveCount(0);
    await page.getByRole('combobox', { name: 'Storyboard source' }).click();
    await expect(
      page.getByRole('option', { name: 'From a brief' }),
    ).toBeVisible();
    await expect(
      page.getByRole('option', { name: 'Remix a video' }),
    ).toBeVisible();
  });
});
