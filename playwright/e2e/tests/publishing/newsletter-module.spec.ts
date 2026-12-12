import { createPlaywrightMockApiRoutePattern } from '../../config/environment';
import { mockActiveSubscription } from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { buildUnhandledApiMockBody } from '../../utils/api-interceptor';
import { brandPath } from '../../utils/app-chrome';
import { assertRouteLoads } from '../../utils/app-page-sweep';
import { expectNoErrorOverlay } from '../../utils/route-assertions';

type SavedIssue = {
  id: string;
  label: string;
  topic: string;
  content: string;
  status: string;
  summary?: string;
};

const ISSUE_ID = 'newsletter-browser-issue';
const resource = (issue: SavedIssue) => ({
  attributes: {
    ...issue,
    accessLevel: 'public',
    createdAt: '2026-01-01T10:00:00Z',
    updatedAt: '2026-01-01T10:00:00Z',
  },
  id: issue.id,
  type: 'newsletter',
});
const emptyCollection = { data: [], meta: { page: 1, pageSize: 25, total: 0 } };

test.describe('newsletter module @core', () => {
  test.use({ navigateOnSetup: false });

  test('authenticated author composes, saves, reopens and edits an issue without sending mail', async ({
    authenticatedPage: page,
  }, testInfo) => {
    await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
    const issues = new Map<string, SavedIssue>();
    const unsafeWrites: string[] = [];
    await page.route(
      createPlaywrightMockApiRoutePattern('newsletters(?:/.*)?(?:\\?.*)?$'),
      async (route) => {
        const request = route.request();
        const path = new URL(request.url()).pathname.split('/newsletters')[1];
        if (request.method() === 'POST' && !path) {
          const draft = request.postDataJSON();
          const issue = { ...draft, id: ISSUE_ID } as SavedIssue;
          issues.set(ISSUE_ID, issue);
          await route.fulfill({ json: { data: resource(issue) }, status: 201 });
        } else if (request.method() === 'PATCH' && path === `/${ISSUE_ID}`) {
          const previous = issues.get(ISSUE_ID);
          if (!previous)
            throw new Error('Cannot update an issue before it exists');
          const issue = {
            ...previous,
            ...request.postDataJSON(),
          } as SavedIssue;
          issues.set(ISSUE_ID, issue);
          await route.fulfill({ json: { data: resource(issue) } });
        } else if (request.method() !== 'GET') {
          unsafeWrites.push(request.url());
          await route.abort();
        } else if (!path) {
          await route.fulfill({
            json: {
              data: [...issues.values()].map(resource),
              meta: { page: 1, pageSize: 25, total: issues.size },
            },
          });
        } else if (path === `/${ISSUE_ID}/context`) {
          await route.fulfill({
            json: {
              data: {
                brandVoice: null,
                contextSources: [],
                recentNewsletters: [],
                selectedContext: [],
                selectedContextIds: [],
                sourceRefs: [],
              },
            },
          });
        } else if (path === `/${ISSUE_ID}/deliveries`) {
          await route.fulfill({ json: emptyCollection });
        } else if (issues.has(ISSUE_ID) && path === `/${ISSUE_ID}`) {
          await route.fulfill({
            json: { data: resource(issues.get(ISSUE_ID) as SavedIssue) },
          });
        } else {
          await route.fulfill({
            json: { errors: [{ status: '404', detail: 'Issue not found' }] },
            status: 404,
          });
        }
      },
    );
    await page.route(
      createPlaywrightMockApiRoutePattern('brands/brand-1/newsletter/.*'),
      async (route) => {
        if (route.request().method() !== 'GET') {
          unsafeWrites.push(route.request().url());
          await route.abort();
          return;
        }
        const path = new URL(route.request().url()).pathname;
        await route.fulfill({
          json: path.endsWith('/stats')
            ? {
                data: {
                  active: 0,
                  pending: 0,
                  total: 0,
                  bounced: 0,
                  complained: 0,
                  unsubscribed: 0,
                },
              }
            : emptyCollection,
        });
      },
    );
    await page.goto(brandPath('/newsletter/write'), {
      waitUntil: 'domcontentloaded',
      timeout: 120_000,
    });
    await page
      .getByLabel('Subject', { exact: true })
      .fill('Browser acceptance issue');
    await page
      .getByLabel('Body', { exact: true })
      .fill('A saved newsletter body.');
    await page.getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/newsletter/issues/${ISSUE_ID}$`));
    await expect(page.getByPlaceholder('Newsletter label')).toHaveValue(
      'Browser acceptance issue',
    );
    await expect(
      page.getByLabel('Newsletter content', { exact: true }),
    ).toHaveValue('A saved newsletter body.');
    await expect(
      page.getByRole('button', { name: 'Send to 0 subscribers', exact: true }),
    ).toBeDisabled();
    await expect(page.getByLabel('Send later (optional)')).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Preview email', exact: true }),
    ).toBeVisible();
    const sidebar = page
      .getByTestId('desktop-sidebar-rail')
      .getByTestId('sidebar-shell');
    await expect(sidebar).toHaveAttribute(
      'data-shell-current-app',
      'newsletter',
    );
    await sidebar.getByRole('link', { name: 'Issues', exact: true }).click();
    await expect(
      page.getByRole('link', { name: /Browser acceptance issue/ }),
    ).toBeVisible();
    await page.getByRole('link', { name: /Browser acceptance issue/ }).click();
    await expect(
      page.getByLabel('Newsletter content', { exact: true }),
    ).toHaveValue('A saved newsletter body.');
    await page
      .getByLabel('Newsletter content', { exact: true })
      .fill('Updated newsletter body, saved after reopening.');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(
      page.getByText('Unsaved changes', { exact: true }),
    ).toHaveCount(0);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(
      page.getByLabel('Newsletter content', { exact: true }),
    ).toHaveValue('Updated newsletter body, saved after reopening.');
    expect(issues.get(ISSUE_ID)?.content).toBe(
      'Updated newsletter body, saved after reopening.',
    );
    expect(unsafeWrites).toEqual([]);
    await expectNoErrorOverlay(page);
    await testInfo.attach('newsletter-saved-issue', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('subscriber, settings and reports render populated scoped responses', async ({
    authenticatedPage: page,
  }) => {
    await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
    const unsafeWrites: string[] = [];
    await page.route(
      createPlaywrightMockApiRoutePattern('brands/brand-1/newsletter/.*'),
      async (route) => {
        if (route.request().method() !== 'GET') {
          unsafeWrites.push(route.request().url());
          await route.abort();
          return;
        }
        const url = new URL(route.request().url());
        let json = buildUnhandledApiMockBody(url.toString());
        if (url.pathname.endsWith('/subscribers')) {
          json = {
            data: [
              {
                id: 'reader-1',
                type: 'brand-subscriber',
                attributes: {
                  brandId: 'brand-1',
                  email: 'reader@example.test',
                  name: 'Newsletter Reader',
                  tags: [],
                  status: 'active',
                  source: 'manual',
                  createdAt: '2026-01-02T10:00:00Z',
                },
              },
            ],
            meta: { page: 1, pageSize: 50, totalCount: 1 },
          };
        } else if (url.pathname.endsWith('/settings')) {
          const body = json as {
            data: { attributes: Record<string, unknown> };
          };
          body.data.attributes.senderName = 'Brand editorial';
        } else if (url.pathname.endsWith('/analytics')) {
          const body = json as { data: { sends: unknown[] } };
          body.data.sends = [
            {
              id: 'send-1',
              newsletterId: ISSUE_ID,
              subject: 'January newsletter',
              status: 'completed',
              scheduledFor: '2026-01-02T10:00:00Z',
              startedAt: '2026-01-02T10:00:00Z',
              completedAt: '2026-01-02T10:01:00Z',
              recipientCount: 10,
              sent: 10,
              delivered: 10,
              uniqueOpens: 5,
              totalOpens: 6,
              uniqueClicks: 2,
              totalClicks: 3,
              bounced: 0,
              complained: 0,
              unsubscribed: 0,
            },
          ];
        }
        await route.fulfill({ json });
      },
    );
    await assertRouteLoads(page, brandPath('/newsletter/subscribers'));
    await expect(
      page.getByText('reader@example.test', { exact: true }),
    ).toBeVisible();
    await assertRouteLoads(page, brandPath('/newsletter/settings'));
    await expect(page.getByLabel('Sender name', { exact: true })).toHaveValue(
      'Brand editorial',
    );
    const request = page.waitForRequest((request) =>
      new URL(request.url()).pathname.endsWith(
        '/brands/brand-1/newsletter/analytics',
      ),
    );
    await assertRouteLoads(
      page,
      `${brandPath('/newsletter/analytics')}?startDate=2026-01-01&endDate=2026-01-07&source=legacy`,
    );
    const reportUrl = new URL((await request).url());
    expect(reportUrl.searchParams.get('from')).toBe('2026-01-01T00:00:00.000Z');
    expect(reportUrl.searchParams.get('to')).toBe('2026-01-07T23:59:59.999Z');
    await expect(
      page.getByText('January newsletter', { exact: true }),
    ).toBeVisible();
    await expect(page.getByText('No issues sent in this period')).toHaveCount(
      0,
    );
    expect(unsafeWrites).toEqual([]);
  });

  test('empty report collections render without an application boundary', async ({
    authenticatedPage: page,
  }) => {
    await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
    await page.route(
      createPlaywrightMockApiRoutePattern(
        'brands/brand-1/newsletter/analytics(?:\\?.*)?$',
      ),
      async (route) => {
        await route.fulfill({ json: emptyCollection });
      },
    );
    await assertRouteLoads(page, brandPath('/newsletter/analytics'));
    await expect(page.getByText('No issues sent in this period')).toBeVisible();
  });

  test('legacy newsletter links keep queries and open the standalone app', async ({
    authenticatedPage: page,
  }) => {
    await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
    const unsafeWrites: string[] = [];
    await page.route(
      createPlaywrightMockApiRoutePattern('brands/brand-1/newsletter/.*'),
      async (route) => {
        if (route.request().method() !== 'GET') {
          unsafeWrites.push(route.request().url());
          await route.abort();
          return;
        }
        const path = new URL(route.request().url()).pathname;
        const data = path.endsWith('/analytics')
          ? {
              data: {
                sends: [],
                totals: {},
                growth: [],
                topLinks: [],
                sources: [],
                recentActivity: [],
              },
            }
          : path.endsWith('/stats')
            ? {
                data: {
                  active: 0,
                  pending: 0,
                  total: 0,
                  bounced: 0,
                  complained: 0,
                  unsubscribed: 0,
                },
              }
            : path.endsWith('/settings')
              ? {
                  data: {
                    id: 'brand-1',
                    type: 'newsletter-setting',
                    attributes: {
                      senderName: '',
                      replyTo: '',
                      postalAddress: '',
                      footerText: '',
                      isAttributionEnabled: true,
                      isWelcomeEnabled: false,
                      paidPriceCredits: null,
                    },
                  },
                }
              : path.endsWith('/usage')
                ? {
                    data: {
                      subscribers: 0,
                      emailsThisMonth: 0,
                      emailLimit: null,
                      subscriberLimit: null,
                      plan: 'unlimited',
                    },
                  }
                : emptyCollection;
        await route.fulfill({ json: data });
      },
    );
    for (const [legacy, canonical, search, heading] of [
      [
        '/publishing/newsletter',
        '/newsletter/subscribers',
        'status=active&page=2',
        'Newsletter',
      ],
      [
        '/publishing/newsletter/settings',
        '/newsletter/settings',
        'tab=sender',
        'Newsletter settings',
      ],
      [
        '/analytics/newsletter',
        '/newsletter/analytics',
        'startDate=2026-01-01&endDate=2026-01-07',
        'No issues sent in this period',
      ],
    ]) {
      await page.goto(`${brandPath(legacy)}?${search}`, {
        waitUntil: 'domcontentloaded',
        timeout: 120_000,
      });
      const url = new URL(page.url());
      expect(url.pathname).toBe(brandPath(canonical));
      for (const [key, value] of new URLSearchParams(search))
        expect(url.searchParams.get(key)).toBe(value);
      await expect(
        page.getByText(heading, { exact: true }).first(),
      ).toBeVisible();
      await expect(
        page.getByTestId('desktop-sidebar-rail').getByTestId('sidebar-shell'),
      ).toHaveAttribute('data-shell-current-app', 'newsletter');
      await expectNoErrorOverlay(page);
    }
    expect(unsafeWrites).toEqual([]);
  });
});
