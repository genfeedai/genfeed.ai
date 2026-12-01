import { describe, expect, it } from 'vitest';
import {
  IngredientCategory,
  LibraryPlace,
  LibraryShelf,
  TagMatchMode,
} from '..';

import {
  createLibraryBrowserRoute,
  createLibraryShelfRoute,
  findLibraryTypeKey,
  LIBRARY_QUERY_KEYS,
  LIBRARY_TYPE_CATEGORIES,
  parseLibraryTypeKey,
  resolveAdminLibraryAxisRoute,
  resolveLibraryAxisRoute,
} from './library-routes.constant';
import { APP_ROUTES } from './routes.constant';

describe('createLibraryShelfRoute', () => {
  it('filters All assets by the lowercase shelf product key', () => {
    expect(createLibraryShelfRoute(LibraryShelf.NEEDS_REVIEW)).toBe(
      '/library/assets?shelf=needs-review',
    );
  });
});

describe('library type keys', () => {
  it.each([
    [[IngredientCategory.IMAGE_EDIT, IngredientCategory.IMAGE], 'image'],
    [[IngredientCategory.AUDIO, IngredientCategory.MUSIC], 'audio'],
    [[IngredientCategory.AVATAR], 'avatar'],
    [[IngredientCategory.IMAGE], undefined],
    [[IngredientCategory.IMAGE, IngredientCategory.VIDEO], undefined],
  ])('finds the type that is exactly %j', (categories, key) => {
    expect(findLibraryTypeKey(categories)).toBe(key);
  });

  it.each([
    ['video', 'video'],
    ['toString', undefined],
    ['VIDEO', undefined],
    [undefined, undefined],
  ])('parses ?type=%s', (value, key) => {
    expect(parseLibraryTypeKey(value)).toBe(key);
  });

  it('never lists the same category under two types', () => {
    const all = Object.values(LIBRARY_TYPE_CATEGORIES).flat();

    expect(all).toEqual(Array.from(new Set(all)));
  });
});

describe('createLibraryBrowserRoute', () => {
  it('defaults to All assets with no filters', () => {
    expect(createLibraryBrowserRoute()).toBe(APP_ROUTES.LIBRARY.ASSETS);
  });

  it('repeats the categories key so the type axis stays multi-select', () => {
    expect(
      createLibraryBrowserRoute(APP_ROUTES.LIBRARY.ASSETS, {
        categories: [IngredientCategory.IMAGE, IngredientCategory.VIDEO],
      }),
    ).toBe('/library/assets?categories=IMAGE&categories=VIDEO');
  });

  it('composes the type and folder axes on a shelf filter', () => {
    expect(
      createLibraryBrowserRoute(
        createLibraryShelfRoute(LibraryShelf.APPROVED),
        {
          categories: [IngredientCategory.VIDEO],
          folderId: 'folder-1',
        },
      ),
    ).toBe('/library/assets?shelf=approved&categories=VIDEO&folder=folder-1');
  });

  it('repeats the characters key beside the other filters', () => {
    expect(
      createLibraryBrowserRoute(APP_ROUTES.LIBRARY.ASSETS, {
        categories: [IngredientCategory.IMAGE],
        characters: ['c1', 'c2'],
      }),
    ).toBe('/library/assets?categories=IMAGE&characters=c1&characters=c2');
  });

  it('repeats the tags key and carries the match mode so a filtered view can be shared', () => {
    expect(
      createLibraryBrowserRoute(APP_ROUTES.LIBRARY.ASSETS, {
        tagMatch: TagMatchMode.ALL,
        tags: ['t1', 't2'],
      }),
    ).toBe('/library/assets?tags=t1&tags=t2&tagMatch=all');
  });

  it('replaces tags already on the route instead of stacking them', () => {
    expect(
      createLibraryBrowserRoute('/library/assets?tags=old', { tags: ['new'] }),
    ).toBe('/library/assets?tags=new');
  });

  it('encodes search terms', () => {
    expect(
      createLibraryBrowserRoute(APP_ROUTES.LIBRARY.ASSETS, {
        search: 'launch teaser',
      }),
    ).toBe(`/library/assets?${LIBRARY_QUERY_KEYS.SEARCH}=launch+teaser`);
  });

  it('carries the view so a shared link keeps the layout', () => {
    expect(
      createLibraryBrowserRoute(APP_ROUTES.LIBRARY.ASSETS, {
        view: 'list',
      }),
    ).toBe(`/library/assets?${LIBRARY_QUERY_KEYS.VIEW}=list`);
  });
});

describe('resolveLibraryAxisRoute', () => {
  it('moves to the Trash page and keeps the type as a param', () => {
    expect(
      resolveLibraryAxisRoute({
        categories: [IngredientCategory.IMAGE],
        place: LibraryPlace.TRASH,
        route: '/library/assets',
      }),
    ).toEqual({ params: [['categories', 'IMAGE']], route: '/library/trash' });
  });

  it('leaves Trash for All assets when the place changes', () => {
    expect(
      resolveLibraryAxisRoute({
        place: LibraryPlace.STARRED,
        route: '/library/trash',
      }),
    ).toEqual({ params: [['starred', 'true']], route: '/library/assets' });
  });

  it('keeps the page it is on and writes type and shelf as params', () => {
    expect(
      resolveLibraryAxisRoute({
        categories: [IngredientCategory.GIF],
        route: '/library/imported',
        shelf: LibraryShelf.APPROVED,
      }),
    ).toEqual({
      params: [
        ['type', 'gif'],
        ['shelf', 'approved'],
      ],
      route: '/library/imported',
    });
  });

  it('writes a selection that is not exactly one type as categories', () => {
    expect(
      resolveLibraryAxisRoute({
        categories: [IngredientCategory.IMAGE, IngredientCategory.VIDEO],
      }),
    ).toEqual({
      params: [
        ['categories', 'IMAGE'],
        ['categories', 'VIDEO'],
      ],
      route: '/library/assets',
    });
  });

  it('defaults to All assets with no params', () => {
    expect(resolveLibraryAxisRoute({})).toEqual({
      params: [],
      route: '/library/assets',
    });
  });
});

describe('resolveAdminLibraryAxisRoute', () => {
  it('filters the admin Library by ?type=, like the app', () => {
    expect(
      resolveAdminLibraryAxisRoute([
        IngredientCategory.VIDEO,
        IngredientCategory.VIDEO_EDIT,
      ]),
    ).toEqual({
      params: [['type', 'video']],
      route: '/admin/content/ingredients',
    });
  });

  it('writes any other selection as categories on the admin Library', () => {
    expect(resolveAdminLibraryAxisRoute()).toEqual({
      params: [],
      route: '/admin/content/ingredients',
    });
    expect(
      resolveAdminLibraryAxisRoute([
        IngredientCategory.IMAGE,
        IngredientCategory.VIDEO,
      ]).params,
    ).toEqual([
      ['categories', 'IMAGE'],
      ['categories', 'VIDEO'],
    ]);
  });
});
