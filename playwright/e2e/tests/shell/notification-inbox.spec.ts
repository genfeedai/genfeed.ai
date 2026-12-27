import { ActivityKey } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { Page } from '@playwright/test';
import {
  createAuthenticatedPage,
  expect,
  test,
} from '../../fixtures/auth.fixture';
import { orgPath } from '../../utils/app-chrome';

// Browser UI proof uses mocked HTTP. Recipient isolation is proven separately with real Postgres.
async function mockInbox(page: Page, label: string, slug: string) {
  let readAt: string | null = null;
  let failRead = true;
  // A finished picture is read through the ingredient's media grant, never a
  // URL built from its id.
  await page.route('**/ingredients/batch**', async (route) => {
    await route.fulfill({
      json: {
        data: [
          {
            attributes: {
              category: 'IMAGE',
              mediaDelivery: {
                expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
                id: 'img-e2e-1',
                purpose: 'preview',
                state: 'READY',
                url: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7#img-e2e-1',
              },
            },
            id: 'img-e2e-1',
            type: 'ingredients',
          },
        ],
      },
    });
  });
  await page.route('**/v1/users/me/notification-inbox**', async (route) => {
    const url = new URL(route.request().url());
    if (route.request().method() === 'PATCH') {
      if (failRead) {
        failRead = false;
        await route.fulfill({ status: 503, json: { message: 'Try again' } });
        return;
      }
      readAt = new Date().toISOString();
    }
    if (
      url.pathname.endsWith('unread-count') ||
      route.request().method() === 'PATCH'
    ) {
      await route.fulfill({
        json: {
          data: {
            type: 'notification-inbox-count',
            id: 'count',
            attributes: { unreadCount: readAt ? 0 : 1 },
          },
        },
      });
      return;
    }
    if (url.searchParams.has('cursor')) {
      await route.fulfill({
        json: {
          data: [
            {
              type: 'notification-inbox',
              id: 'older',
              attributes: {
                topic: 'agent.status',
                occurredAt: '2026-09-04T10:00:00Z',
                readAt: '2026-09-04T11:00:00Z',
                outcome: 'failed',
                sourceHref: `/${slug}/~/agent/older-thread`,
                sourceLabel: 'Older conversation',
                failure: null,
              },
            },
          ],
          links: { cursor: { nextCursor: null, hasMore: false } },
        },
      });
      return;
    }
    await route.fulfill({
      json: {
        data: [
          {
            type: 'notification-inbox',
            id: 'notice',
            attributes: {
              topic: 'agent.status',
              occurredAt: '2026-09-05T10:00:00Z',
              readAt,
              outcome: 'failed',
              sourceHref: null,
              sourceLabel: null,
              failure: {
                title: label,
                summary: 'The run did not finish.',
                recovery: 'Retry the message.',
              },
            },
          },
          {
            type: 'notification-inbox',
            id: 'picture',
            attributes: {
              topic: 'generation.status',
              occurredAt: '2026-09-05T09:45:00Z',
              readAt: '2026-09-05T09:50:00Z',
              outcome: 'completed',
              severity: 'success',
              sourceHref: `/${slug}/~/workspace/activity`,
              sourceLabel: null,
              failure: null,
              activity: {
                id: 'activity-picture',
                key: ActivityKey.IMAGE_GENERATED,
                value: 'img-e2e-1',
                source: 'image-generate',
                brandId: null,
                entityId: 'img-e2e-1',
                entityModel: 'Ingredient',
                createdAt: '2026-09-05T09:45:00Z',
              },
            },
          },
          {
            type: 'notification-inbox',
            id: 'approval',
            attributes: {
              topic: 'approval.requests',
              occurredAt: '2026-09-05T09:00:00Z',
              readAt: '2026-09-05T09:30:00Z',
              outcome: 'failed',
              severity: 'warning',
              sourceHref: `/${slug}/~/publishing/approvals?approval=mcp_approval%3Aapr-1`,
              sourceLabel: 'Generate · Type: image',
              failure: null,
              activity: {
                id: 'activity-approval',
                key: ActivityKey.MCP_APPROVAL_REQUESTED,
                value: 'Generate · Type: image',
                source: 'mcp-approval',
                brandId: null,
                entityId: 'apr-1',
                entityModel: 'McpApproval',
                createdAt: '2026-09-05T09:00:00Z',
              },
            },
          },
        ],
        links: {
          cursor: {
            nextCursor: '2026-09-05T10:00:00.000Z|notice',
            hasMore: true,
          },
        },
      },
    });
  });
}

for (const fixture of [
  {
    userId: 'inbox-alice',
    orgId: 'alpha-inbox',
    slug: 'alpha',
    label: 'Alice agent alert',
    isSheet: false,
    viewport: { width: 1280, height: 720 },
  },
  {
    userId: 'inbox-bob',
    orgId: 'bravo-inbox',
    slug: 'bravo',
    label: 'Bob agent alert',
    isSheet: true,
    viewport: { width: 390, height: 844 },
  },
]) {
  test(`inbox history and retry for ${fixture.userId}`, async ({
    browser,
  }, testInfo) => {
    const context = await browser.newContext({ viewport: fixture.viewport });
    const page = await context.newPage();
    await createAuthenticatedPage(
      page,
      context,
      {
        userId: fixture.userId,
        organizationId: fixture.orgId,
      },
      orgPath(APP_ROUTES.APPS.ROOT),
    );
    await page.route('**/v1/organizations**', async (route) => {
      if (
        route.request().method() === 'GET' &&
        new URL(route.request().url()).searchParams.get('mine') === 'true'
      ) {
        await route.fulfill({
          json: [
            {
              id: fixture.orgId,
              slug: fixture.slug,
              label: fixture.slug,
              isActive: true,
              isOwner: true,
              brand: null,
            },
          ],
        });
        return;
      }
      await route.fallback();
    });
    await mockInbox(page, fixture.label, fixture.slug);
    await page.goto(`/${fixture.slug}/~${APP_ROUTES.APPS.ROOT}`);
    // The bell opens the inbox in the right drawer (a bottom sheet on a
    // phone), not a dropdown, and is the only control that closes it.
    const trigger = page.getByRole('button', {
      name: 'Open notifications, 1 unread',
    });
    await expect(trigger).toBeVisible();
    await trigger.focus();
    await page.keyboard.press('Enter');
    const inbox = page.getByRole('region', {
      exact: true,
      name: 'Notifications',
    });
    await expect(inbox).toBeVisible();
    if (fixture.isSheet) {
      // The phone sheet is a modal dialog: the page behind it, bell included,
      // is hidden from the accessibility tree until the sheet closes.
      await expect(
        page.getByRole('dialog', { name: 'Notifications' }),
      ).toBeVisible();
    } else {
      await expect(
        page.getByRole('button', { name: 'Close notifications, 1 unread' }),
      ).toHaveAttribute('aria-expanded', 'true');
    }
    const alertRow = inbox
      .getByTestId('notification-inbox-row')
      .filter({ hasText: fixture.label });
    await expect(alertRow).toBeVisible();
    await expect(page.getByText('Source unavailable')).toBeAttached();
    await page.getByRole('button', { name: 'Mark read', exact: true }).click();
    const inlineError = page
      .getByRole('alert')
      .filter({ hasText: 'Could not mark notifications read' });
    const debugDialog = page.getByRole('dialog', { name: 'Request failed' });
    await expect
      .poll(
        async () =>
          (await debugDialog.isVisible()) || (await inlineError.isVisible()),
      )
      .toBe(true);
    if (await debugDialog.isVisible()) {
      await debugDialog
        .getByRole('button', { name: 'Close', exact: true })
        .click();
    }
    // The drawer stays open behind the error dialog.
    await expect(inbox).toBeVisible();
    await expect(inlineError).toBeVisible();
    // The settings page behind the drawer has its own Retry buttons.
    await inbox.getByRole('button', { name: 'Retry', exact: true }).click();
    if (fixture.isSheet) {
      await expect(
        inbox.getByRole('button', { exact: true, name: 'Mark read' }),
      ).toHaveCount(0);
    } else {
      await expect(
        page.getByRole('button', { name: 'Close notifications, 0 unread' }),
      ).toBeVisible();
    }
    await expect(alertRow).toHaveCount(0);
    await page.reload();
    await expect(inbox).toBeHidden();
    await page
      .getByRole('button', { name: 'Open notifications, 0 unread' })
      .click();
    const showRead = inbox.getByRole('button', {
      name: 'Show read notifications',
    });
    await expect(showRead).toBeVisible();
    await expect(alertRow).toHaveCount(0);
    await showRead.click();
    await expect(
      inbox.getByRole('button', { name: 'Hide read notifications' }),
    ).toBeVisible();
    await expect(alertRow).toBeVisible();
    await expect(page.getByText('Unread', { exact: true })).toHaveCount(0);
    // A finished generation shows its picture and opens the Library, not the
    // Activity page.
    const pictureRow = page
      .getByTestId('notification-inbox-row')
      .filter({ hasText: 'Ready in your Library.' });
    await expect(pictureRow.locator('img')).toHaveAttribute('src', /img-e2e-1/);
    await expect(pictureRow.getByRole('link')).toHaveAttribute(
      'href',
      /\/~\/library\/assets$/,
    );
    // A tool approval alert opens the approvals queue on that approval, not
    // the Activity page, and says what the tool would do.
    const approvalLink = page
      .getByRole('link')
      .filter({ hasText: 'Tool approval needed' });
    await expect(approvalLink).toContainText('Generate · Type: image');
    await expect(approvalLink).toHaveAttribute(
      'href',
      `/${fixture.slug}/~/publishing/approvals?approval=mcp_approval%3Aapr-1`,
    );
    await page
      .getByRole('button', { name: 'Load older notifications' })
      .click();
    await expect(page.getByText('Older conversation')).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath('inbox.png'),
      fullPage: false,
    });
    const expectedThreadUrl = new URL(
      `/${fixture.slug}/~/agent/older-thread`,
      page.url(),
    ).href;
    await page
      .getByRole('link')
      .filter({ hasText: 'Older conversation' })
      .click();
    // `/agent/[id]` is the split master + Threads layout: the URL selects the
    // thread, and the panel opens it from the loaded list, so no per-thread
    // request is made for an id the list does not hold.
    await expect(page).toHaveURL(expectedThreadUrl);
    await expect(
      page.getByRole('region', { name: 'Primary workspace canvas' }),
    ).toBeVisible();
    await context.close();
  });
}
