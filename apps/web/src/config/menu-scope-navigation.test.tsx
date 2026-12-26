import type { MenuItemConfig } from '@genfeedai/contracts/interfaces/ui/menu-config.interface';
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useMenuShared } from '@/components/menus/shared/useMenuShared';
import { getAnalyticsMenuItemsForScope } from '@/config/analytics-menu-items.config';
import { AUTOMATION_MENU_ITEMS } from '@/config/automation-menu-items.config';
import { DISCOVERY_MENU_ITEMS } from '@/config/discovery-menu-items.config';
import { APP_MENU_ITEMS } from '@/config/menu-items.config';
import { NEWSLETTER_MENU_ITEMS } from '@/config/newsletter-menu-items.config';
import { PUBLISHING_MENU_ITEMS } from '@/config/publishing-menu-items.config';

const route = vi.hoisted(() => ({
  pathname: '/genfeed/genfeedai/analytics/overview',
  selectedBrand: { organization: { slug: 'genfeed' }, slug: 'stale-brand' },
}));

vi.mock('next/navigation', () => ({
  // The shell lives above the dynamic route layouts, so params may be empty.
  useParams: () => ({}),
  usePathname: () => route.pathname,
  useRouter: () => ({ prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ selectedBrand: route.selectedBrand }),
}));

vi.mock('@genfeedai/contexts/ui/sidebar-navigation-context', () => ({
  useSidebarNavigation: () => ({
    enterNestedGroup: vi.fn(),
    exitNestedGroup: vi.fn(),
    nestedGroupId: null,
  }),
}));

vi.mock('@genfeedai/hooks/ui/use-theme-logo/use-theme-logo', () => ({
  useThemeLogo: () => '',
}));

function useScopedMenu(items: MenuItemConfig[]) {
  return useMenuShared({ config: { items, logoHref: '/' } });
}

describe('shared menu destinations preserve the route scope', () => {
  beforeEach(() => {
    route.pathname = '/genfeed/genfeedai/analytics/overview';
    route.selectedBrand.slug = 'stale-brand';
  });

  const brandItems = getAnalyticsMenuItemsForScope('genfeedai');

  it.each(brandItems)(
    'keeps the URL brand and highlights $label ($href)',
    (item) => {
      route.pathname = `/genfeed/genfeedai${item.href}`;
      const { result } = renderHook(() => useScopedMenu(brandItems));

      expect(result.current.prefixHref(item)).toBe(route.pathname);
      expect(result.current.isActiveItem(item)).toBe(true);
    },
  );

  const orgItems = getAnalyticsMenuItemsForScope('~');

  it.each(orgItems)(
    'stays brandless and highlights $label ($href) on org routes',
    (item) => {
      route.pathname = `/genfeed/~${item.href}`;
      const { result } = renderHook(() => useScopedMenu(orgItems));

      expect(result.current.prefixHref(item)).toBe(route.pathname);
      expect(result.current.isActiveItem(item)).toBe(true);
    },
  );

  it('updates shared links when switching brands or clearing the brand', () => {
    const posts = brandItems.find((item) => item.label === 'Overview');
    expect(posts).toBeDefined();
    if (!posts) throw new Error('Overview menu item missing');

    const { result, rerender } = renderHook(() => useScopedMenu(brandItems));
    expect(result.current.prefixHref(posts)).toBe(
      '/genfeed/genfeedai/analytics/overview',
    );

    route.pathname = '/genfeed/another-brand/analytics/overview';
    rerender();
    expect(result.current.prefixHref(posts)).toBe(route.pathname);
    expect(result.current.isActiveItem(posts)).toBe(true);

    route.pathname = '/genfeed/~/analytics/overview';
    rerender();
    expect(result.current.prefixHref(posts)).toBe(route.pathname);
    expect(result.current.isActiveItem(posts)).toBe(true);
  });
});

describe('the menu row a page highlights', () => {
  const ANALYTICS = getAnalyticsMenuItemsForScope('genfeedai');

  it.each<[path: string, items: MenuItemConfig[], labels: string[]]>([
    ['/analytics', ANALYTICS, ['Overview']],
    ['/analytics/overview', ANALYTICS, ['Overview']],
    ['/analytics/posts', ANALYTICS, ['Posts']],
    // Pages without a row of their own light nothing, least of all Overview.
    ['/analytics/accounts', ANALYTICS, []],
    ['/analytics/accounts/account-1', ANALYTICS, []],
    ['/newsletter/analytics', NEWSLETTER_MENU_ITEMS, ['Analytics']],
    ['/automation', AUTOMATION_MENU_ITEMS, ['Overview']],
    ['/automation/overview', AUTOMATION_MENU_ITEMS, ['Overview']],
    ['/automation/workflows/workflow-1', AUTOMATION_MENU_ITEMS, ['Workflows']],
    ['/automation/content-runs', AUTOMATION_MENU_ITEMS, ['Runs']],
    ['/automation/content-runs/run-1', AUTOMATION_MENU_ITEMS, ['Runs']],
    ['/automation/library/images', AUTOMATION_MENU_ITEMS, ['Agents']],
    ['/publishing/batches/approval-1', PUBLISHING_MENU_ITEMS, ['Approvals']],
    ['/workspace', APP_MENU_ITEMS, ['Overview']],
    ['/workspace/tasks/task-1', APP_MENU_ITEMS, ['Tasks']],
    ['/discovery', DISCOVERY_MENU_ITEMS, ['For you']],
    ['/discovery/trends/trend-1', DISCOVERY_MENU_ITEMS, ['Trends']],
  ])('%s', (path, items, labels) => {
    route.pathname = `/genfeed/genfeedai${path}`;
    const { result } = renderHook(() => useScopedMenu(items));

    expect(
      items
        .filter((item) => result.current.isActiveItem(item))
        .map((item) => item.label),
    ).toEqual(labels);
  });
});
