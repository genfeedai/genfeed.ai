import { describe, expect, it } from 'vitest';
import {
  ROUTE_MANIFEST_ADMIN_CATEGORIES,
  ROUTE_MANIFEST_ADMIN_PAGES,
  ROUTE_MANIFEST_APPS,
  ROUTE_MANIFEST_GROUPS,
} from './route-manifest.constant';
import { APP_ROUTE_PREFIXES } from './routes.constant';

describe('route manifest apps', () => {
  it('roots every rail app at a product route prefix', () => {
    const prefixes = new Set<string>(Object.values(APP_ROUTE_PREFIXES));

    expect(
      ROUTE_MANIFEST_APPS.filter((app) => !prefixes.has(app.rootPath)).map(
        (app) => app.id,
      ),
    ).toEqual([]);
  });

  it('keeps each app home and bare-root redirect inside the app', () => {
    const outside = ROUTE_MANIFEST_APPS.flatMap((app) =>
      [app.homePath, app.bareRootRedirect]
        .filter((path): path is string => path !== undefined)
        .filter((path) => !path.startsWith(app.rootPath))
        .map((path) => `${app.id}: ${path}`),
    );

    expect(outside).toEqual([]);
  });

  it('places messages in daily core apps and playground in secondary apps', () => {
    expect(
      ROUTE_MANIFEST_APPS.filter((app) => app.group === 'daily').map(
        (app) => app.id,
      ),
    ).toEqual([
      'agent',
      'workspace',
      'discovery',
      'library',
      'publishing',
      'analytics',
      'messages',
    ]);
    expect(
      ROUTE_MANIFEST_APPS.filter((app) => app.group === 'app').map(
        (app) => app.id,
      ),
    ).toEqual(expect.arrayContaining(['playground', 'ads']));
  });
});

describe('route manifest pages', () => {
  it.each([
    ['/workspace/tasks/:id', '/workspace/tasks'],
    ['/editor/:id', '/editor'],
    ['/discovery/trends/:id', '/discovery/trends?source=trends'],
  ])('links %s back to its list in every scope', (path, parentHref) => {
    const pages = ROUTE_MANIFEST_GROUPS.flatMap((group) => group.pages)
      .map((page) => (typeof page === 'string' ? { path: page } : page))
      .filter((page) => page.path === path);

    expect(pages.length).toBeGreaterThan(0);
    for (const page of pages) {
      expect(page).toMatchObject({ parent: { href: parentHref } });
    }
  });
});

describe('route manifest admin', () => {
  it('lists every sidebar page under a category that has a rail icon', () => {
    const categories = new Set<string>(
      ROUTE_MANIFEST_ADMIN_CATEGORIES.map((category) => category.id),
    );

    expect(
      ROUTE_MANIFEST_ADMIN_PAGES.flatMap((page) =>
        page.menu && !categories.has(page.menu.category) ? [page.path] : [],
      ),
    ).toEqual([]);
  });

  it('gives each sidebar entry its own id', () => {
    const ids = ROUTE_MANIFEST_ADMIN_PAGES.flatMap((page) =>
      page.menu ? [page.menu.id] : [],
    );

    expect(new Set(ids).size).toBe(ids.length);
  });

  it('keeps every admin page under /admin', () => {
    expect(
      ROUTE_MANIFEST_ADMIN_PAGES.filter(
        (page) => !page.path.startsWith('/admin'),
      ),
    ).toEqual([]);
  });
});
