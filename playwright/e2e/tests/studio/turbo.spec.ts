import { TurboProjectKind } from '@genfeedai/contracts';
import { playwrightApiEndpoint } from '../../config/environment';
import { expect, test } from '../../fixtures/auth.fixture';
import { mockTurboProject } from '../../fixtures/turbo-projects.fixture';
import { expectConversationOutputLayout } from '../../utils/agent-output-layout';
import { openSidePanelDetails } from '../../utils/side-panel';
import { expectStarterThumbnails } from '../../utils/starter-cards';

const base = '/test-org/brand-1/turbo';
test.describe('Persisted Turbo projects', () => {
  test('opens a project as a conversation with the project in the side panel', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    await mockTurboProject(page, TurboProjectKind.IDEAS);
    await page.goto(`${base}/persisted-project`);

    await expectConversationOutputLayout(page);
    await expect(
      page
        .getByRole('navigation', { name: 'Breadcrumb' })
        .getByRole('link', { name: 'Projects' }),
    ).toBeVisible();
  });

  test('idea choices, generated ideas, quote, approval and per-target timing survive reloads', async ({
    authenticatedPage: page,
  }) => {
    const state = await mockTurboProject(page, TurboProjectKind.IDEAS);
    await page.goto(`${base}/persisted-project`);
    await page.getByRole('button', { name: 'Options' }).click();
    await page
      .getByRole('textbox', { name: 'Creative angle' })
      .fill('Launch week');
    await expect
      .poll(() => state.getProject().settings.ideas?.angle)
      .toBe('Launch week');
    await page.reload();
    await page.getByRole('button', { name: 'Options' }).click();
    await expect(
      page.getByRole('textbox', { name: 'Creative angle' }),
    ).toHaveValue('Launch week');
    await page
      .getByRole('button', { name: 'Generate ideas', exact: true })
      .click();
    await expect(page.getByText('Launch idea', { exact: true })).toBeVisible();
    // Generating also prices the ideas, so the quote is already waiting.
    await expect(
      page.getByRole('button', { name: 'Accept quote and generate' }),
    ).toBeVisible();
    await page.reload();
    await expect(page.getByText('Launch idea', { exact: true })).toBeVisible();
    await page.reload();
    await page
      .getByRole('button', { name: 'Accept quote and generate' })
      .click();
    await expect(
      page.getByRole('button', { name: 'Approve', exact: true }),
    ).toBeVisible();
    await page.reload();
    await page.getByRole('button', { name: 'Approve', exact: true }).click();
    await page.getByRole('radio', { name: 'Schedule', exact: true }).click();
    await page.getByRole('checkbox', { name: 'Turbo Instagram' }).check();
    await page
      .getByLabel('Publish time for Turbo Instagram')
      .fill('2030-10-01T12:30');
    await expect
      .poll(
        () => state.getProject().settings.schedule?.targets[0]?.scheduledDate,
      )
      .toBeTruthy();
    await page.reload();
    await expect(
      page.getByRole('checkbox', { name: 'Turbo Instagram' }),
    ).toBeChecked();
    await expect(
      page.getByLabel('Publish time for Turbo Instagram'),
    ).toHaveValue('2030-10-01T12:30');
    await page.getByRole('button', { name: 'Schedule approved items' }).click();
    await expect.poll(() => state.scheduled.length).toBe(1);
    expect(state.scheduled[0].targets[0]).toMatchObject({
      credentialId: 'project-instagram',
      scheduledDate: expect.any(String),
    });
    await page.reload();
    await expect(
      page.getByText('Scheduled', { exact: true }).first(),
    ).toBeVisible();
  });

  test('workflow video input survives reload and its output reaches the shared review inbox', async ({
    authenticatedPage: page,
  }) => {
    const state = await mockTurboProject(page, TurboProjectKind.WORKFLOW, {
      deferGeneration: true,
    });
    await page.goto(`${base}/persisted-project`);
    await page.getByLabel('Add images or videos').setInputFiles({
      name: 'input.mp4',
      mimeType: 'video/mp4',
      buffer: Buffer.from('mock-upload'),
    });
    await expect
      .poll(() => state.getProject().items?.[0]?.inputIngredientId)
      .toBe('video-input');
    await page.reload();
    await expect(page.getByText('video-input', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Start workflow project' }).click();
    await expect(
      page.getByText('Generating', { exact: true }).first(),
    ).toBeVisible();
    await page.goto(base);
    state.completeGeneration();
    await page.goto(`${base}/persisted-project`);
    await expect(
      page.getByRole('link', { name: 'Open review inbox' }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole('button', { name: 'Approve', exact: true }),
    ).toBeVisible();
    await page.getByRole('link', { name: 'Open review inbox' }).click();
    await expect(page).toHaveURL(/publishing\/approvals/);
    // The Details tab holds the draft's prompt and names where it came from.
    await openSidePanelDetails(page);
    await expect(
      page.getByText('Saved project output', { exact: true }).first(),
    ).toBeVisible();
    await expect(
      page.getByText('Saved workflow', { exact: true }),
    ).toBeVisible();
  });

  test('describes a project in the workspace prompt, opens it and finds it in the list', async ({
    authenticatedPage: page,
  }) => {
    const state = await mockTurboProject(page, TurboProjectKind.IDEAS);
    await page.goto(base);
    // No separate list or new page: the prompt is on the left, projects on the right.
    await expect(
      page.getByRole('heading', { name: 'What should Turbo make?' }),
    ).toBeVisible();
    await expect(
      page.getByRole('link', { name: /Saved project/ }),
    ).toBeVisible();
    await page
      .getByRole('textbox', { name: 'Creative angle' })
      .fill('Launch collection');
    await page
      .getByRole('button', { name: 'Create project', exact: true })
      .click();
    await expect(page).toHaveURL(new RegExp(`${base}/persisted-project`));
    expect(state.getProject().name).toBe('Launch collection');
    await expect
      .poll(() => state.getProject().settings.ideas?.angle)
      .toBe('Launch collection');
    // A fresh idea draft keeps its name under the collapsed Options.
    await page.getByRole('button', { name: 'Options' }).click();
    await expect(
      page.getByRole('textbox', { name: 'Project name' }),
    ).toHaveValue('Launch collection');
    await page
      .getByRole('navigation', { name: 'Breadcrumb' })
      .getByRole('link', { name: 'Projects' })
      .click();
    await expect(page).toHaveURL(new RegExp(`${base}/?$`));
    await expect(
      page.getByRole('link', { name: /Launch collection/ }),
    ).toBeVisible();
  });

  test('starts from a starter card on mobile without horizontal scrolling', async ({
    authenticatedPage: page,
  }) => {
    await mockTurboProject(page, TurboProjectKind.IDEAS);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(base);
    await expectStarterThumbnails(page, 3);
    await page.getByRole('button', { name: /Weekly content mix/ }).click();
    await expect(
      page.getByRole('textbox', { name: 'Creative angle' }),
    ).toContainText('A balanced week of posts');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(overflow).toBe(false);
  });

  test('invalid files and permanent upload errors do not block later valid uploads or saves', async ({
    authenticatedPage: page,
  }) => {
    const state = await mockTurboProject(page, TurboProjectKind.WORKFLOW);
    const statuses = [413, 422];
    await page.route(
      `${playwrightApiEndpoint}/videos/upload`,
      async (route) => {
        const status = statuses.shift();
        if (!status) return route.fallback();
        await route.fulfill({
          status,
          json: {
            errors: [
              { status: String(status), detail: 'Upload rejected permanently' },
            ],
          },
        });
      },
    );
    await page.goto(`${base}/persisted-project`);
    const input = page.getByLabel('Add images or videos');
    await input.setInputFiles({
      name: 'invalid.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('invalid'),
    });
    await expect(
      page
        .getByRole('status')
        .filter({ hasText: 'Choose an image or video file.' }),
    ).toBeVisible();
    expect(statuses).toEqual([413, 422]);
    for (const name of ['oversized.mp4', 'invalid-content.mp4']) {
      await input.setInputFiles({
        name,
        mimeType: 'video/mp4',
        buffer: Buffer.from('invalid'),
      });
      await expect(
        page
          .getByRole('alert')
          .filter({ hasText: 'Upload rejected permanently' }),
      ).toBeVisible();
      await expect(input).toBeEnabled();
      await expect(
        page.getByRole('dialog', { name: 'Request failed', exact: true }),
      ).toHaveCount(0);
      await page
        .getByRole('textbox', { name: 'Project name' })
        .fill(`Saved after ${name}`);
      await expect
        .poll(() => state.getProject().name)
        .toBe(`Saved after ${name}`);
    }
    await input.setInputFiles({
      name: 'valid.mp4',
      mimeType: 'video/mp4',
      buffer: Buffer.from('valid'),
    });
    await expect
      .poll(() => state.getProject().items?.[0]?.inputIngredientId)
      .toBe('video-input');
    await expect(
      page.getByRole('button', { name: 'Start workflow project' }),
    ).toBeEnabled();
  });

  test('says so when the ideas were written without the brand rules', async ({
    authenticatedPage: page,
  }) => {
    const notice =
      "Written with Genfeed's default style because this brand's rules could not be read. Check it against your brand before you publish.";
    await mockTurboProject(page, TurboProjectKind.IDEAS, {
      ideasNotice: notice,
    });
    await page.goto(`${base}/persisted-project`);
    await page
      .getByRole('button', { name: 'Generate ideas', exact: true })
      .click();
    await expect(page.getByText(notice)).toBeVisible();
  });

  test('the workspace offers ideas and workflow creation when there are no saved workflows', async ({
    authenticatedPage: page,
  }) => {
    await mockTurboProject(page, TurboProjectKind.IDEAS);
    await page.route('**/workflows?**', (route) =>
      route.fulfill({ json: { data: [] } }),
    );
    await page.goto(base);
    await page.getByRole('combobox', { name: 'Project source' }).click();
    await page.getByRole('option', { name: 'From a workflow' }).click();
    await expect(
      page.getByText('No saved workflows yet.', { exact: false }),
    ).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'Create a workflow' }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'From ideas', exact: true }),
    ).toBeEnabled();
  });
});
