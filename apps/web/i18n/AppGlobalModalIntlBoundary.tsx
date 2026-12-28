'use client';

import { STUDIO_APP_ROUTE_PREFIXES } from '@genfeedai/contracts/constants';
import type { LayoutProps } from '@genfeedai/props/layout/layout.props';
import type {
  GlobalModalKind,
  GlobalModalRenderer,
} from '@genfeedai/props/modals/global-modals.props';
import { usePathname } from 'next/navigation';
import { isValidElement, lazy, Suspense, useState } from 'react';
import { normalizeProtectedPathname } from '@/lib/navigation/operator-shell';
import type { IntlMessageTree } from '@/props/providers/intl-provider.props';
import AppPageIntlProvider from './AppPageIntlProvider';

function createModalCatalog(load: () => Promise<{ default: IntlMessageTree }>) {
  return lazy(async () => {
    const { default: pages } = await load();
    return {
      default: function ModalCatalog({ children }: LayoutProps) {
        return (
          <AppPageIntlProvider pages={pages}>{children}</AppPageIntlProvider>
        );
      },
    };
  });
}

const CATALOGS = {
  admin: createModalCatalog(() => import('./page-scopes/admin')),
  ads: createModalCatalog(() => import('./page-scopes/ads')),
  agent: createModalCatalog(() => import('./page-scopes/agent')),
  analytics: createModalCatalog(() => import('./page-scopes/analytics')),
  apps: createModalCatalog(() => import('./page-scopes/apps')),
  'asset-modal': createModalCatalog(() => import('./page-scopes/asset-modal')),
  automation: createModalCatalog(() => import('./page-scopes/automation')),
  'brand-settings': createModalCatalog(
    () => import('./page-scopes/brand-settings'),
  ),
  connect: createModalCatalog(() => import('./page-scopes/connect')),
  discovery: createModalCatalog(() => import('./page-scopes/discovery')),
  library: createModalCatalog(() => import('./page-scopes/library')),
  messages: createModalCatalog(() => import('./page-scopes/messages')),
  onboarding: createModalCatalog(() => import('./page-scopes/onboarding')),
  'organization-settings': createModalCatalog(
    () => import('./page-scopes/organization-settings'),
  ),
  overview: createModalCatalog(() => import('./page-scopes/overview')),
  'personal-settings': createModalCatalog(
    () => import('./page-scopes/personal-settings'),
  ),
  platforms: createModalCatalog(() => import('./page-scopes/platforms')),
  newsletter: createModalCatalog(() => import('./page-scopes/publishing')),
  publishing: createModalCatalog(() => import('./page-scopes/publishing')),
  studio: createModalCatalog(() => import('./page-scopes/studio')),
  support: createModalCatalog(() => import('./page-scopes/creator-payments')),
  workspace: createModalCatalog(() => import('./page-scopes/workspace')),
};

type ModalCatalogScope = keyof typeof CATALOGS;

export function resolveModalCatalogScope(
  kind: GlobalModalKind,
  pathname: string | null,
): ModalCatalogScope | undefined {
  if (kind === 'brand' || kind === 'gallery') {
    return 'asset-modal';
  }
  if (kind !== 'confirm') return undefined;
  const area = normalizeProtectedPathname(pathname).split('/')[1];
  if (!area && pathname) return 'workspace';
  if (area === 'settings') {
    const segments = pathname?.split('/').filter(Boolean) ?? [];
    if (segments[1] === '~') return 'organization-settings';
    if (segments[2] === 'settings') return 'brand-settings';
    return 'personal-settings';
  }
  if (area === 'tasks') return 'workspace';
  if (
    area === 'edit' ||
    STUDIO_APP_ROUTE_PREFIXES.some((prefix) => prefix === `/${area}`)
  ) {
    return 'studio';
  }
  return area && Object.hasOwn(CATALOGS, area)
    ? (area as ModalCatalogScope)
    : undefined;
}

interface AppGlobalModalIntlBoundaryProps extends LayoutProps {
  kind: GlobalModalKind;
}

export default function AppGlobalModalIntlBoundary({
  children,
  kind,
}: AppGlobalModalIntlBoundaryProps) {
  const pathname = usePathname();
  const [scope] = useState(() => resolveModalCatalogScope(kind, pathname));
  if (!scope) return children;
  const Catalog = CATALOGS[scope];
  return (
    <Suspense fallback={null}>
      <Catalog>{children}</Catalog>
    </Suspense>
  );
}

/**
 * The bounded asset catalog (library inspector, tags, brand overview) for a
 * host-owned panel that is not a global modal, such as the ingredient and
 * brand panels in the right context sidebar. Loads only when it mounts.
 */
export function AppAssetCatalogBoundary({ children }: LayoutProps) {
  return (
    <AppGlobalModalIntlBoundary kind="gallery">
      {children}
    </AppGlobalModalIntlBoundary>
  );
}

/**
 * The publishing catalog for a post shown outside Publishing, such as an
 * agent result over its conversation. Loads only when it mounts.
 */
export function AppPublishingCatalogBoundary({ children }: LayoutProps) {
  const Catalog = CATALOGS.publishing;
  return (
    <Suspense fallback={null}>
      <Catalog>{children}</Catalog>
    </Suspense>
  );
}

/** The automation catalog for runs shown outside Automation, likewise. */
export function AppAutomationCatalogBoundary({ children }: LayoutProps) {
  const Catalog = CATALOGS.automation;
  return (
    <Suspense fallback={null}>
      <Catalog>{children}</Catalog>
    </Suspense>
  );
}

/** The library catalog for references shown outside the Library, likewise. */
export function AppLibraryCatalogBoundary({ children }: LayoutProps) {
  const Catalog = CATALOGS.library;
  return (
    <Suspense fallback={null}>
      <Catalog>{children}</Catalog>
    </Suspense>
  );
}

/** The studio catalog for storyboards shown outside Studio, likewise. */
export function AppStudioCatalogBoundary({ children }: LayoutProps) {
  const Catalog = CATALOGS.studio;
  return (
    <Suspense fallback={null}>
      <Catalog>{children}</Catalog>
    </Suspense>
  );
}

/** The analytics catalog for numbers shown outside Analytics, likewise. */
export function AppAnalyticsCatalogBoundary({ children }: LayoutProps) {
  const Catalog = CATALOGS.analytics;
  return (
    <Suspense fallback={null}>
      <Catalog>{children}</Catalog>
    </Suspense>
  );
}

/** The discovery catalog for trends shown outside Discovery, likewise. */
export function AppDiscoveryCatalogBoundary({ children }: LayoutProps) {
  const Catalog = CATALOGS.discovery;
  return (
    <Suspense fallback={null}>
      <Catalog>{children}</Catalog>
    </Suspense>
  );
}

export const renderAppGlobalModal: GlobalModalRenderer = (kind, children) => (
  <AppGlobalModalIntlBoundary
    key={isValidElement(children) ? children.key : kind}
    kind={kind}
  >
    {children}
  </AppGlobalModalIntlBoundary>
);
