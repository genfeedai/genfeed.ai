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

const MOCK_LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80" viewBox="0 0 80 80"><rect width="80" height="80" rx="16" fill="#2563EB"/><text x="40" y="51" text-anchor="middle" font-family="Helvetica,Arial,sans-serif" font-size="34" font-weight="700" fill="#FFFFFF">AD</text></svg>`;
const MOCK_BANNER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="180" viewBox="0 0 600 180"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#1E3A8A"/><stop offset="100%" stop-color="#2563EB"/></linearGradient></defs><rect width="600" height="180" fill="url(#g)"/><rect x="0" y="172" width="600" height="8" fill="#F59E0B"/><text x="36" y="84" font-family="Helvetica,Arial,sans-serif" font-size="28" font-weight="700" fill="#FFFFFF">Acme Dispatch</text><text x="36" y="118" font-family="Helvetica,Arial,sans-serif" font-size="15" fill="#DBEAFE">Product notes, design systems &amp; studio dispatches</text></svg>`;

const MOCK_PREVIEW_PAYLOAD = {
  html: `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>Spring Dispatch: Branded Email Preview</title>
<style>
.gf-body p{margin:0 0 16px;}
.gf-body h1,.gf-body h2,.gf-body h3{font-family:'Montserrat','Helvetica Neue',Helvetica,Arial,sans-serif;color:#18181B;line-height:1.25;margin:28px 0 12px;}
.gf-body a{color:#2563EB;}
.gf-body img{max-width:100%;height:auto;}
.gf-body blockquote{margin:0 0 16px;padding:4px 0 4px 16px;border-left:3px solid #F59E0B;color:#71717A;}
@media (max-width:620px){.gf-pad{padding-left:20px !important;padding-right:20px !important;}}
html[data-gf-theme="light"]{color-scheme:light;}
html[data-gf-theme="dark"]{color-scheme:dark;}
@media (prefers-color-scheme: dark){
html:not([data-gf-theme="light"]) body,html:not([data-gf-theme="light"]) .gf-canvas{background:#09090B !important;}
html:not([data-gf-theme="light"]) .gf-card{background:#18181B !important;border-color:#27272A !important;}
html:not([data-gf-theme="light"]) .gf-header,html:not([data-gf-theme="light"]) .gf-footer{border-color:#27272A !important;}
html:not([data-gf-theme="light"]) .gf-text,html:not([data-gf-theme="light"]) .gf-title,html:not([data-gf-theme="light"]) .gf-body,html:not([data-gf-theme="light"]) .gf-body h2{color:#F4F4F5 !important;}
html:not([data-gf-theme="light"]) .gf-muted,html:not([data-gf-theme="light"]) .gf-body blockquote{color:#A1A1AA !important;}
html:not([data-gf-theme="light"]) .gf-body a{color:#93C5FD !important;}
}
html[data-gf-theme="dark"] body,html[data-gf-theme="dark"] .gf-canvas{background:#09090B !important;}
html[data-gf-theme="dark"] .gf-card{background:#18181B !important;border-color:#27272A !important;}
html[data-gf-theme="dark"] .gf-header,html[data-gf-theme="dark"] .gf-footer{border-color:#27272A !important;}
html[data-gf-theme="dark"] .gf-text,html[data-gf-theme="dark"] .gf-title,html[data-gf-theme="dark"] .gf-body,html[data-gf-theme="dark"] .gf-body h2{color:#F4F4F5 !important;}
html[data-gf-theme="dark"] .gf-muted,html[data-gf-theme="dark"] .gf-body blockquote{color:#A1A1AA !important;}
html[data-gf-theme="dark"] .gf-body a{color:#93C5FD !important;}
</style>
</head>
<body class="gf-canvas" style="margin:0;padding:0;background:#F4F4F5;">
<table class="gf-canvas" role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F4F4F5;">
<tr><td align="center" style="padding:24px 12px;">
<table class="gf-card" role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#FFFFFF;border:1px solid #E4E4E7;border-radius:12px;overflow:hidden;font-family:'Montserrat','Helvetica Neue',Helvetica,Arial,sans-serif;">
<tr><td style="height:4px;line-height:4px;font-size:0;background:#F59E0B;">&nbsp;</td></tr>
<tr><td class="gf-header" style="padding:20px 32px;border-bottom:1px solid #E4E4E7;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="padding-right:12px;vertical-align:middle;"><img src="https://cdn.genfeed.test/brand-logo.svg" alt="Acme Dispatch" width="40" height="40" style="display:block;width:40px;height:40px;border-radius:8px;object-fit:cover;border:0;"></td>
<td class="gf-text" style="vertical-align:middle;font-family:'Montserrat','Helvetica Neue',Helvetica,Arial,sans-serif;font-size:16px;font-weight:700;color:#18181B;">Acme Dispatch</td>
</tr></table></td></tr>
<tr><td style="padding:0;"><img src="https://cdn.genfeed.test/brand-banner.svg" alt="" width="600" style="display:block;width:100%;max-width:600px;height:auto;border:0;"></td></tr>
<tr><td class="gf-pad" style="padding:32px;">
<h1 class="gf-title" style="margin:0 0 20px;font-family:'Montserrat','Helvetica Neue',Helvetica,Arial,sans-serif;font-size:26px;line-height:1.25;color:#18181B;">Spring Dispatch: Branded Email Preview</h1>
<div class="gf-body" style="font-family:'Montserrat','Helvetica Neue',Helvetica,Arial,sans-serif;font-size:16px;line-height:1.65;color:#18181B;">
<p style="margin:0 0 16px;">Welcome to the <strong>Spring Dispatch</strong> — our monthly look at what shipped across the studio.</p>
<h2 style="margin:24px 0 12px;font-size:20px;line-height:1.25;color:#18181B;">Highlights this month</h2>
<p style="margin:0 0 16px;">Branded email layouts with dark-mode support, web-safe font stacks, and one-click unsubscribe. Read the <a href="https://genfeed.ai/blog/spring_dispatch?utm_source=newsletter" style="color:#2563EB;text-decoration:underline;">release notes</a>.</p>
<blockquote style="margin:0 0 16px;padding:4px 0 4px 16px;border-left:3px solid #F59E0B;color:#71717A;"><p style="margin:0 0 16px;">Good newsletters feel like the brand that wrote them, whether opened on a phone at night or at a desk in the morning.</p></blockquote>
</div>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 8px;"><tr><td style="border-radius:8px;background:#2563EB;"><a href="https://genfeed.ai/@acme-dispatch" style="display:inline-block;padding:12px 22px;font-size:15px;font-weight:600;color:#FFFFFF;text-decoration:none;border-radius:8px;">Read the full issue</a></td></tr></table>
</td></tr>
<tr><td class="gf-pad gf-footer" style="padding:20px 32px 28px;border-top:1px solid #E4E4E7;text-align:center;">
<p class="gf-muted" style="margin:0 0 6px;color:#71717A;font-size:12px;line-height:18px;"><strong class="gf-text" style="color:#18181B;font-weight:600;">Acme Dispatch</strong> &middot; Jane from Acme</p>
<p class="gf-muted" style="margin:0 0 6px;color:#71717A;font-size:12px;line-height:18px;">100 Market St, San Francisco, CA 94105</p>
<p class="gf-muted" style="margin:0 0 6px;color:#71717A;font-size:12px;line-height:18px;">You received this because you subscribed to Acme Dispatch.</p>
<p class="gf-muted" style="margin:12px 0 0;color:#71717A;font-size:12px;line-height:18px;"><a class="gf-muted" href="#" style="color:#71717A;text-decoration:underline;">Unsubscribe</a> &middot; <a class="gf-muted" href="https://api.genfeed.test/v1/public/newsletter/issues/newsletter-browser-issue" style="color:#71717A;text-decoration:underline;">View in browser</a></p>
<p class="gf-muted" style="margin:12px 0 0;color:#71717A;font-size:12px;line-height:18px;"><a class="gf-muted" href="https://genfeed.ai/?utm_source=newsletter-footer&amp;utm_medium=email&amp;utm_campaign=acme-dispatch" style="color:#71717A;text-decoration:none;">Sent with Genfeed</a></p>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`,
  subject: 'Spring Dispatch: Branded Email Preview',
  text: [
    'Spring Dispatch: Branded Email Preview',
    '',
    'Welcome to the Spring Dispatch — our monthly look at what shipped across the studio.',
    '',
    'Read the release notes (https://genfeed.ai/blog/spring_dispatch?utm_source=newsletter).',
    '',
    'Read the full issue: https://genfeed.ai/@acme-dispatch',
    '',
    '---',
    'Acme Dispatch — Jane from Acme',
    '100 Market St, San Francisco, CA 94105',
    'View in browser: https://api.genfeed.test/v1/public/newsletter/issues/newsletter-browser-issue',
    'Unsubscribe: #',
    'Sent with Genfeed: https://genfeed.ai/?utm_source=newsletter-footer&utm_medium=email&utm_campaign=acme-dispatch',
  ].join('\n'),
};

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
        await route.fallback();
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
        await route.fallback();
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

  test('in-app email preview switches desktop/mobile widths, light/dark themes and plain-text view', async ({
    authenticatedPage: page,
  }, testInfo) => {
    await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
    const unsafeWrites: string[] = [];
    const issue: SavedIssue = {
      content: 'Welcome to the **Spring Dispatch**.',
      id: ISSUE_ID,
      label: MOCK_PREVIEW_PAYLOAD.subject,
      status: 'approved',
      topic: 'Spring Dispatch',
    };
    await page.route('https://cdn.genfeed.test/**', async (route) => {
      const url = route.request().url();
      await route.fulfill({
        body: url.endsWith('brand-logo.svg') ? MOCK_LOGO_SVG : MOCK_BANNER_SVG,
        contentType: 'image/svg+xml',
      });
    });
    await page.route(
      createPlaywrightMockApiRoutePattern('newsletters(?:/.*)?(?:\\?.*)?$'),
      async (route) => {
        const request = route.request();
        const routePath = new URL(request.url()).pathname.split(
          '/newsletters',
        )[1];
        if (request.method() !== 'GET') {
          unsafeWrites.push(request.url());
          await route.abort();
          return;
        }
        if (routePath === `/${ISSUE_ID}`) {
          await route.fulfill({ json: { data: resource(issue) } });
        } else if (routePath === `/${ISSUE_ID}/email-preview`) {
          await route.fulfill({ json: { data: MOCK_PREVIEW_PAYLOAD } });
        } else if (routePath === `/${ISSUE_ID}/context`) {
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
        } else if (routePath === `/${ISSUE_ID}/deliveries`) {
          await route.fulfill({ json: emptyCollection });
        } else {
          await route.fulfill({ json: emptyCollection });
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
        await route.fallback();
      },
    );

    await page.goto(brandPath(`/newsletter/issues/${ISSUE_ID}`), {
      timeout: 120_000,
      waitUntil: 'domcontentloaded',
    });
    await page
      .getByRole('button', { exact: true, name: 'Preview email' })
      .click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    const frame = dialog.locator('iframe[title="Email preview"]');
    await expect(frame).toHaveAttribute('data-preview-viewport', 'desktop');
    await expect(frame).toHaveAttribute('data-preview-theme', 'light');

    const capture = async (name: string) => {
      const png = await dialog.screenshot();
      await testInfo.attach(name, { body: png, contentType: 'image/png' });
    };

    await expect
      .poll(async () => (await frame.boundingBox())?.width ?? 0)
      .toBeGreaterThan(500);
    await capture('newsletter-preview-desktop-light');

    await dialog.getByRole('radio', { exact: true, name: 'Dark' }).click();
    await expect(frame).toHaveAttribute('data-preview-theme', 'dark');
    await capture('newsletter-preview-desktop-dark');

    await dialog.getByRole('radio', { exact: true, name: 'Mobile' }).click();
    await expect(frame).toHaveAttribute('data-preview-viewport', 'mobile');
    await expect
      .poll(async () => (await frame.boundingBox())?.width ?? 999)
      .toBeLessThanOrEqual(390);
    await capture('newsletter-preview-mobile-dark');

    await dialog.getByRole('radio', { exact: true, name: 'Light' }).click();
    await expect(frame).toHaveAttribute('data-preview-theme', 'light');
    await capture('newsletter-preview-mobile-light');

    await dialog
      .getByRole('radio', { exact: true, name: 'Plain text' })
      .click();
    await expect(
      dialog.getByTestId('newsletter-preview-plain-text'),
    ).toContainText(
      'Sent with Genfeed: https://genfeed.ai/?utm_source=newsletter-footer',
    );
    expect(unsafeWrites).toEqual([]);
    await expectNoErrorOverlay(page);
  });
});
