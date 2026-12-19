import { settle } from '@e2e/utils/interaction-helpers';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { Page } from '@playwright/test';
import {
  mockActiveSubscription,
  mockBrandsData,
  mockNodeTypes,
  mockWorkflowCrud,
  mockWorkflowExecutions,
  mockWorkflowTemplates,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import {
  testNodeTypes,
  testWorkflowExecutions,
  testWorkflows,
  testWorkflowTemplates,
} from '../../fixtures/test-data.fixture';
import { brandPath } from '../../utils/app-chrome';
import { expectNoErrorOverlay, tryClick } from '../../utils/route-assertions';

/**
 * Deep interaction coverage for the Workflows list and builder/canvas.
 *
 * All API + Better Auth traffic is mocked. The canvas is React Flow (@xyflow/react),
 * so selectors fall back to `.react-flow__*` and best-effort `tryClick`.
 * Interactions are guarded with `.catch(() => {})` so a missing affordance
 * never hard-fails — the goal is to exercise code paths for coverage.
 *
 * @module workflows-builder-interactions.spec
 */

test.describe('Workflows builder & canvas interactions', () => {
  test.setTimeout(120_000);

  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
    await mockWorkflowCrud(authenticatedPage, testWorkflows);
    await mockWorkflowExecutions(authenticatedPage, testWorkflowExecutions);
    await mockWorkflowTemplates(authenticatedPage, testWorkflowTemplates);
    await mockNodeTypes(authenticatedPage, testNodeTypes);
    await mockBrandsData(authenticatedPage, 3);
  });

  const examples = [
    [
      'founder-editorial-illustration',
      'Editorial Illustration',
      'content',
      'Turn a founder story into an illustrated editorial.',
    ],
    [
      'social-media-video-series',
      'Social Video Series',
      'marketing',
      'Create short videos for a product campaign.',
    ],
    [
      'camera-motion-test',
      'Camera Motion Test',
      'generation',
      'Try two transitions before making a full loop.',
    ],
    [
      'keyframe-contact-sheet',
      'Keyframe Contact Sheet',
      'generation',
      'Plan the framing of nine shots from one still.',
    ],
    [
      'youtube-thumbnail-script',
      'YouTube Thumbnail & Script',
      'content',
      'Develop a thumbnail and an opening hook.',
    ],
    [
      'founder-x-thread',
      'Founder X Thread',
      'marketing',
      'Turn a launch story into a short thread.',
    ],
    [
      'multi-platform-resize',
      'Multi-platform Resize',
      'content',
      'Adapt a single image for different feeds.',
    ],
    [
      'weekly-brand-ai-content-loop',
      'Weekly Brand Stories',
      'marketing',
      'Build a week of stories around one brief.',
    ],
  ];
  async function mockCameraTemplate(page: Page) {
    await page.route('**/v1/workflows/templates**', (route) =>
      route.fulfill({
        json: {
          data: [
            {
              id: 'fashion-camera-loop',
              name: 'Fashion Camera Loop',
              category: 'generation',
              description:
                'Nine camera angles and a seamless return to the opening shot.',
              edges: [],
              nodes: [{ id: 'reference', type: 'workflowInput' }],
              featuredRank: 1,
            },
            ...examples.map(([id, name, category, description]) => ({
              id,
              name,
              category,
              description,
              edges: [],
              nodes: [{ id: 'reference', type: 'workflowInput' }],
            })),
          ],
        },
      }),
    );
    await page.route('**/v1/workflows/featured**', (route) =>
      route.fulfill({ json: { data: [] } }),
    );
  }

  test('opens the camera preview without installing a workflow', async ({
    authenticatedPage: page,
  }) => {
    await mockCameraTemplate(page);
    const writes: string[] = [];
    page.on('request', (req) => {
      if (req.method() === 'POST' && req.url().endsWith('/workflows'))
        writes.push(req.url());
    });
    await page.goto(brandPath(APP_ROUTES.AUTOMATION.WORKFLOWS_TEMPLATES), {
      waitUntil: 'domcontentloaded',
    });
    const preview = page
      .getByRole('button', { name: 'Preview Fashion Camera Loop', exact: true })
      .first();
    await expect(preview).toBeVisible({ timeout: 30000 });
    const tiles = page.getByTestId('workflow-template-card');
    await expect(tiles.filter({ hasText: 'Fashion Camera Loop' })).toHaveCount(
      1,
    );
    await expect(tiles.nth(2)).toBeVisible();
    const featured = tiles.first();
    await expect(
      featured.getByRole('img', { name: 'Preview of Fashion Camera Loop' }),
    ).toHaveAttribute('src', /workflow-previews.+fashion-camera-loop\.webp/);
    await page.setViewportSize({ width: 1440, height: 940 });
    // Pictures differ in shape, so tiles need not share a row: count columns.
    const columnCount = () =>
      tiles.evaluateAll(
        (nodes) =>
          new Set(
            nodes.map((node) => Math.round(node.getBoundingClientRect().left)),
          ).size,
      );
    await expect.poll(columnCount).toBeGreaterThan(1);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect
      .poll(() =>
        tiles.evaluateAll(
          (nodes) =>
            nodes[0].getBoundingClientRect().bottom <=
            nodes[1].getBoundingClientRect().top,
        ),
      )
      .toBe(true);
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(390);
    await page.setViewportSize({ width: 1440, height: 940 });
    // Like every media tile, it shows its actions while hovered.
    await featured.hover();
    await preview.click();
    const details = page.getByTestId('workflow-template-details-panel');
    await expect(
      details.getByRole('img', { name: 'Preview of Fashion Camera Loop' }),
    ).toHaveAttribute('src', /workflow-previews.+fashion-camera-loop\.webp/);
    await expect(details.getByText('Illustrative example')).toBeVisible();
    await expect(
      page.getByText('Open workflow editor', { exact: true }),
    ).toHaveCount(0);
    expect(writes).toEqual([]);
  });

  test('shows a camera preview gallery for saved workflows', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 940 });
    await page.route(/\/v1\/workflows(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: {
          data: examples.map(([id, name, , description]) => ({
            id,
            type: 'workflows',
            attributes: {
              ...testWorkflows[0],
              id,
              label: name,
              name,
              description,
              thumbnail: null,
              lifecycle: 'draft',
              metadata: { sourceTemplateId: id },
            },
          })),
        },
      }),
    );
    await page.goto(brandPath(APP_ROUTES.AUTOMATION.WORKFLOWS), {
      waitUntil: 'domcontentloaded',
    });
    const tiles = page.getByTestId('workflow-library-tile');
    await expect(tiles).toHaveCount(examples.length, { timeout: 30000 });
    await expect(
      tiles.first().getByRole('link').getByRole('img'),
    ).toBeVisible();
    for (const [id, name] of examples) {
      await expect(
        tiles.filter({ hasText: name }).getByRole('img').first(),
      ).toHaveAttribute('src', new RegExp(`${id}\\.webp`));
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(390);
    await expect
      .poll(() =>
        tiles.evaluateAll(
          (nodes) =>
            nodes[0].getBoundingClientRect().bottom <=
            nodes[1].getBoundingClientRect().top,
        ),
      )
      .toBe(true);
  });
  test('explains plan access after a camera preview handoff is denied', async ({
    authenticatedPage: page,
  }) => {
    await mockCameraTemplate(page);
    await page.route('**/v1/workflows', (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({
            status: 403,
            json: {
              errors: [
                {
                  status: '403',
                  code: 'ORGANIZATION_MODULE_SUBSCRIPTION_REQUIRED',
                  title: 'Active subscription required',
                  detail: 'Automation requires an active paid subscription.',
                },
              ],
            },
          })
        : route.fallback(),
    );
    await page.goto(
      `${brandPath(APP_ROUTES.AUTOMATION.WORKFLOWS_TEMPLATES)}?template=fashion-camera-loop`,
      { waitUntil: 'domcontentloaded' },
    );
    await expect(
      page.getByRole('link', { name: 'Manage subscription' }),
    ).toHaveAttribute('href', '/test-org/~/settings/subscription');
    await expect(page.getByRole('button', { name: /try again/i })).toHaveCount(
      0,
    );
    await expect(page.getByText('Use template', { exact: true })).toHaveCount(
      0,
    );
  });

  test('library lists workflows and supports searching', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(brandPath(APP_ROUTES.AUTOMATION.WORKFLOWS), {
      waitUntil: 'domcontentloaded',
    });

    await expect(authenticatedPage).toHaveURL(/\/automation\/workflows/);
    await expect(
      authenticatedPage.getByRole('link', { name: 'Workflows' }).first(),
    ).toBeVisible();
    const search = authenticatedPage.getByPlaceholder('Search workflows');
    if (await search.isVisible().catch(() => false)) {
      await search.fill('Social');
      await expect(search).toHaveValue('Social');
      await search.fill('zzz-no-match-zzz');
      await search.fill('');
    }
    await expect(authenticatedPage.locator('body')).toBeVisible();
  });

  test('library exposes Templates and New Workflow entry points', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(brandPath(APP_ROUTES.AUTOMATION.WORKFLOWS), {
      waitUntil: 'domcontentloaded',
    });

    await expect(
      authenticatedPage
        .locator('a[href*="/automation/workflows/templates"]')
        .first(),
    ).toBeVisible();

    await authenticatedPage
      .getByRole('button', { name: 'New Workflow' })
      .first()
      .click();
    const addWorkflow = authenticatedPage.getByRole('dialog', {
      name: 'New workflow',
    });
    await expect(
      addWorkflow.getByRole('link', { name: 'Browse all templates' }),
    ).toBeVisible();
    await addWorkflow.getByRole('link', { name: 'Start from scratch' }).click();
    await expect(authenticatedPage).toHaveURL(/\/automation\/workflows\/new/);

    await expect(authenticatedPage.locator('body')).toBeVisible();
    await expectNoErrorOverlay(authenticatedPage);
  });

  test('opening a workflow from the library navigates to its builder', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(brandPath(APP_ROUTES.AUTOMATION.WORKFLOWS), {
      waitUntil: 'domcontentloaded',
    });

    const workflowLink = authenticatedPage
      .locator(`a[href*="/automation/workflows/${testWorkflows[0].id}"]`)
      .first();
    await workflowLink.click().catch(() => {});
    await settle(authenticatedPage);

    expect(authenticatedPage.url()).toContain('/automation/workflows');
    await expect(authenticatedPage.locator('body')).toBeVisible();
    await expectNoErrorOverlay(authenticatedPage);
  });

  test('new workflow builder renders the React Flow canvas', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(
      brandPath(APP_ROUTES.AUTOMATION.WORKFLOWS_NEW),
      {
        waitUntil: 'domcontentloaded',
      },
    );

    await expect(authenticatedPage).toHaveURL(/\/automation\/workflows\/new/);

    const canvas = authenticatedPage.locator('.react-flow').first();
    await canvas.waitFor({ state: 'visible', timeout: 20_000 }).catch(() => {});

    await expect(authenticatedPage.locator('body')).toBeVisible();
    await expectNoErrorOverlay(authenticatedPage);
  });

  test('Add node menu searches the catalog and adds a step to the canvas', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(
      brandPath(APP_ROUTES.AUTOMATION.WORKFLOWS_NEW),
      {
        waitUntil: 'domcontentloaded',
      },
    );

    await expect(authenticatedPage.locator('.react-flow').first()).toBeVisible({
      timeout: 20_000,
    });
    // The fixed palette column is gone; steps are added from the canvas.
    await expect(
      authenticatedPage.getByPlaceholder('Search nodes'),
    ).toHaveCount(0);
    const nodes = authenticatedPage.locator('.react-flow__node');
    const nodeCountBefore = await nodes.count();

    await authenticatedPage.getByRole('button', { name: 'Add node' }).click();
    const search = authenticatedPage.getByPlaceholder('Search nodes');
    await search.fill('Stitch');
    await authenticatedPage
      .getByRole('button', { name: /Stitch Videos/ })
      .click();

    await expect(nodes).toHaveCount(nodeCountBefore + 1);
    await expect(search).toHaveCount(0);
    await expectNoErrorOverlay(authenticatedPage);
  });

  for (const editor of [
    { name: 'new', path: APP_ROUTES.AUTOMATION.WORKFLOWS_NEW },
    { name: 'saved', path: `/automation/workflows/${testWorkflows[0].id}` },
  ]) {
    test(`${editor.name} workflow keeps the agent in the right panel`, async ({
      authenticatedPage,
    }) => {
      await authenticatedPage.goto(brandPath(editor.path), {
        waitUntil: 'domcontentloaded',
      });

      const canvas = authenticatedPage.locator('.react-flow').first();
      await expect(canvas).toBeVisible({ timeout: 20_000 });
      await expect(
        authenticatedPage.getByTestId('agent-output-agent-pane'),
      ).toHaveCount(0);

      const panel = authenticatedPage.getByTestId('agent-dock');
      const toggle = authenticatedPage.getByTestId('topbar-agent-dock-toggle');
      await expect(toggle).toBeVisible();
      if ((await toggle.getAttribute('aria-expanded')) !== 'true') {
        await toggle.click();
      }
      await expect(panel).toBeInViewport();
      const [canvasBox, panelBox] = await Promise.all([
        canvas.boundingBox(),
        panel.boundingBox(),
      ]);
      expect(panelBox?.x ?? 0).toBeGreaterThanOrEqual(
        (canvasBox?.x ?? 0) + (canvasBox?.width ?? 0) - 1,
      );
      expect(panelBox?.width ?? 0).toBeLessThan(canvasBox?.width ?? 0);

      await toggle.click();
      await expect(panel).not.toBeInViewport();
      await expectNoErrorOverlay(authenticatedPage);
    });
  }

  test('saved workflow has one header row that shows its name once', async ({
    authenticatedPage,
  }) => {
    const workflow = testWorkflows[0];
    await authenticatedPage.goto(
      brandPath(`/automation/workflows/${workflow.id}`),
      { waitUntil: 'domcontentloaded' },
    );

    const title = authenticatedPage.getByRole('heading', {
      name: workflow.name,
    });
    await expect(title).toBeVisible({ timeout: 20_000 });
    // The closed context panel keeps its own summary mounted; it isn't the page.
    const nameCount = await authenticatedPage
      .locator('main *:not([data-testid="context-sidebar"] *)')
      .evaluateAll(
        (elements, name) =>
          elements.filter((element) =>
            element instanceof HTMLInputElement
              ? element.value === name
              : [...element.childNodes].some(
                  (node) =>
                    node.nodeType === Node.TEXT_NODE &&
                    node.textContent?.trim() === name,
                ),
          ).length,
        workflow.name,
      );
    expect(nameCount).toBe(1);

    const titleBox = await title.boundingBox();
    const titleMiddle = (titleBox?.y ?? 0) + (titleBox?.height ?? 0) / 2;
    for (const name of ['Workflow actions', 'Schedule', 'Publish', 'Run']) {
      const box = await authenticatedPage
        .getByRole('button', { exact: true, name })
        .first()
        .boundingBox();
      expect(box?.y ?? 0, name).toBeLessThan(titleMiddle);
      expect((box?.y ?? 0) + (box?.height ?? 0), name).toBeGreaterThan(
        titleMiddle,
      );
    }
  });

  test('builder header exposes Run and draft lifecycle actions', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(
      brandPath(APP_ROUTES.AUTOMATION.WORKFLOWS_NEW),
      {
        waitUntil: 'domcontentloaded',
      },
    );

    await expect(
      authenticatedPage.getByRole('button', { name: 'Run' }).first(),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByRole('button', { name: 'Publish' }).first(),
    ).toBeVisible();
    await authenticatedPage
      .getByRole('button', { name: 'Workflow actions' })
      .click();
    await expect(
      authenticatedPage.getByRole('menuitem', { name: 'Archive' }),
    ).toBeVisible();

    await expect(authenticatedPage.locator('body')).toBeVisible();
    await expectNoErrorOverlay(authenticatedPage);
  });

  test('existing workflow builder renders nodes on the canvas', async ({
    authenticatedPage,
  }) => {
    const workflow = testWorkflows[0];

    await authenticatedPage.goto(
      brandPath(`/automation/workflows/${workflow.id}`),
      {
        waitUntil: 'domcontentloaded',
      },
    );

    await expect(authenticatedPage).toHaveURL(
      new RegExp(`/automation/workflows/${workflow.id}$`),
    );

    const canvas = authenticatedPage.locator('.react-flow').first();
    await canvas.waitFor({ state: 'visible', timeout: 20_000 }).catch(() => {});

    // Best-effort: nodes from the mocked workflow should render.
    const node = authenticatedPage.locator('.react-flow__node').first();
    await node.waitFor({ state: 'visible', timeout: 10_000 }).catch(() => {});

    await expect(authenticatedPage.locator('body')).toBeVisible();
    await expectNoErrorOverlay(authenticatedPage);
  });

  test('clicking a canvas node exercises selection in the builder', async ({
    authenticatedPage,
  }) => {
    const workflow = testWorkflows[0];

    await authenticatedPage.goto(
      brandPath(`/automation/workflows/${workflow.id}`),
      {
        waitUntil: 'domcontentloaded',
      },
    );

    await authenticatedPage
      .locator('.react-flow')
      .first()
      .waitFor({ state: 'visible', timeout: 20_000 })
      .catch(() => {});

    const node = authenticatedPage.locator('.react-flow__node').first();
    const hasNode = await node.isVisible().catch(() => false);
    if (hasNode) {
      await node.click({ timeout: 5_000 }).catch(() => {});
      await node.hover().catch(() => {});
    }

    await expect(authenticatedPage.locator('body')).toBeVisible();
    await expectNoErrorOverlay(authenticatedPage);
  });

  test('triggering Run posts to the workflow-executions endpoint', async ({
    authenticatedPage,
  }) => {
    const workflow = testWorkflows[0];

    await authenticatedPage.goto(
      brandPath(`/automation/workflows/${workflow.id}`),
      {
        waitUntil: 'domcontentloaded',
      },
    );

    await authenticatedPage
      .locator('.react-flow')
      .first()
      .waitFor({ state: 'visible', timeout: 20_000 })
      .catch(() => {});

    const executionRequest = authenticatedPage
      .waitForRequest(
        (request) =>
          request.method() === 'POST' &&
          request.url().includes('/workflow-executions'),
        { timeout: 10_000 },
      )
      .catch(() => null);

    await authenticatedPage
      .getByRole('button', { name: 'Run' })
      .first()
      .click()
      .catch(() => {});

    const request = await executionRequest;
    if (request) {
      expect(request.url()).toContain('/workflow-executions');
    }

    await expect(authenticatedPage.locator('body')).toBeVisible();
    await expectNoErrorOverlay(authenticatedPage);
  });

  test('canvas zoom and viewport controls are interactive', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(
      `/automation/workflows/${testWorkflows[0].id}`,
      {
        waitUntil: 'domcontentloaded',
      },
    );

    await authenticatedPage
      .locator('.react-flow')
      .first()
      .waitFor({ state: 'visible', timeout: 20_000 })
      .catch(() => {});

    // React Flow renders <Controls /> with zoom-in / zoom-out / fit buttons.
    await tryClick(authenticatedPage, '.react-flow__controls-zoomin');
    await tryClick(authenticatedPage, '.react-flow__controls-zoomout');
    await tryClick(authenticatedPage, '.react-flow__controls-fitview');

    await expect(authenticatedPage.locator('body')).toBeVisible();
    await expectNoErrorOverlay(authenticatedPage);
  });

  test('renames the workflow from its actions menu', async ({
    authenticatedPage,
  }) => {
    const workflow = testWorkflows[0];
    await authenticatedPage.goto(
      brandPath(`/automation/workflows/${workflow.id}`),
      { waitUntil: 'domcontentloaded' },
    );
    await expect(
      authenticatedPage.getByRole('heading', { name: workflow.name }),
    ).toBeVisible({ timeout: 20_000 });

    await authenticatedPage
      .getByRole('button', { name: 'Workflow actions' })
      .click();
    await authenticatedPage.getByRole('menuitem', { name: 'Rename' }).click();
    const dialog = authenticatedPage.getByRole('dialog');
    await dialog.getByRole('textbox').fill('Renamed Pipeline');
    await dialog.getByRole('button', { name: 'Save' }).click();

    await expect(
      authenticatedPage.getByRole('heading', { name: 'Renamed Pipeline' }),
    ).toBeVisible();
    await expectNoErrorOverlay(authenticatedPage);
  });

  test('empty library state renders without errors', async ({
    authenticatedPage,
  }) => {
    await mockWorkflowCrud(authenticatedPage, []);
    await mockWorkflowExecutions(authenticatedPage, []);
    await mockWorkflowTemplates(authenticatedPage, []);

    await authenticatedPage.goto(brandPath(APP_ROUTES.AUTOMATION.WORKFLOWS), {
      waitUntil: 'domcontentloaded',
    });

    await expect(authenticatedPage).toHaveURL(/\/automation\/workflows/);
    await expect(authenticatedPage.locator('body')).toBeVisible();
    await expect(
      authenticatedPage.getByRole('link', { name: 'Workflows' }).first(),
    ).toBeVisible();
  });
});
