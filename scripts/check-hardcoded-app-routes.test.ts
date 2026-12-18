import { describe, expect, it } from 'vitest';
import {
  findAdminRouteContainmentViolations,
  findHardcodedAppRoutes,
} from './check-hardcoded-app-routes';

const ADMIN_FILE =
  'apps/web/app/(protected)/admin/content/example/example-page.tsx';

describe('admin route containment guard', () => {
  it('accepts admin routes and central route constants', () => {
    const source = `
      <Link href="/admin/content/posts" />
      <Link href={APP_ROUTES.ADMIN.CONTENT.POSTS} />
      push(APP_ROUTES.ADMIN.CONTENT.POSTS);
    `;

    expect(findAdminRouteContainmentViolations(source, ADMIN_FILE)).toEqual([]);
  });

  it('rejects links and navigation calls that escape the admin route family', () => {
    const source = `
      <Link href={\`/templates/\${template.id}\`} />
      const tabs = [{ href: '/tags/all', label: 'All' }];
      redirect('/configuration/tags/all');
    `;

    expect(findAdminRouteContainmentViolations(source, ADMIN_FILE)).toEqual([
      {
        file: ADMIN_FILE,
        line: 2,
        path: '/templates/$' + '{template.id}',
      },
      {
        file: ADMIN_FILE,
        line: 3,
        path: '/tags/all',
      },
      {
        file: ADMIN_FILE,
        line: 4,
        path: '/configuration/tags/all',
      },
    ]);
  });

  it('rejects non-admin base paths and pathname comparisons', () => {
    const source = `
      const isListRoute = pathname === '/content/posts';
      <AnalyticsOverview basePath="/analytics" />
    `;

    expect(findAdminRouteContainmentViolations(source, ADMIN_FILE)).toEqual([
      {
        file: ADMIN_FILE,
        line: 2,
        path: '/content/posts',
      },
      {
        file: ADMIN_FILE,
        line: 3,
        path: '/analytics',
      },
    ]);
  });
});

describe('hardcoded app route guard', () => {
  const findPaths = (source: string) =>
    findHardcodedAppRoutes(source, 'apps/web/src/example.tsx').map(
      (violation) => violation.path,
    );

  it('accepts route constants, builders and non-route paths', () => {
    expect(
      findPaths(`
        const logo = '/images/logo.png';
        <Link href={href(APP_ROUTES.SETTINGS.ROOT)} />;
        <Link href={\`\${APP_ROUTES.AGENT.ROOT}/\${id}\`} />;
        <a href="/">Home</a>;
        <a href="https://example.com/settings">Docs</a>;
        value.replace('/a', '/b');
      `),
    ).toEqual([]);
  });

  it('rejects known routes wherever the literal appears', () => {
    expect(
      findPaths(`
        <Link href={orgHref('/settings/brands')} />;
        <List basePath="/analytics" />;
        const isAgent = pathname.startsWith('/agent');
        push(\`/agent/\${id}\`);
      `),
    ).toEqual(['/settings/brands', '/analytics', '/agent', '/agent/']);
  });

  it('rejects links to pages that no route constant names', () => {
    expect(
      findPaths(`
        <Link href={href('/bots')} />;
        push(href(\`/videos/\${id}\`));
        router.push(isBrand ? \`/brands/\${id}\` : fallback);
        const item = { href: '/gone' };
      `),
    ).toEqual(['/bots', '/videos/', '/brands/', '/gone']);
  });
});
