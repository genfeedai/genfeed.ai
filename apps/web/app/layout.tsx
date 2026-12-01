import './styles.css';

import { isBetterAuthEnabled } from '@genfeedai/auth-client/server';
import {
  DEFAULT_THEME,
  THEME_STORAGE_KEY,
} from '@genfeedai/contracts/constants';
import { fontVariables } from '@genfeedai/fonts';
import { metadata as metadataHelper } from '@helpers/media/metadata/metadata.helper';
import { DEFAULT_LOCALE } from '@helpers/ui/locale/locale.helper';
import type { LayoutProps } from '@props/layout/layout.props';
import AppHtmlDocument from '@ui/shell/AppHtmlDocument';
import { GOOGLE_TAG_MANAGER_ID } from '@ui/shell/google-tag-manager';
import { createAppMetadata, createPwaMetadata } from '@ui/shell/metadata';
import type { Metadata, Viewport } from 'next';
import { Suspense } from 'react';
import AnalyticsAnonymousSessionSync from '@/components/analytics/AnalyticsAnonymousSessionSync';
import AppContextSync from '@/components/analytics/AppContextSync';
import AppConsentManager from '@/components/consent/AppConsentManager';
import DesktopDragStrip from '@/components/desktop/DesktopDragStrip';
import AppProviders from '@/components/providers/AppProviders';
import ServiceWorkerRegistrar from '@/components/pwa/ServiceWorkerRegistrar';
import RuntimeConfigScript from '@/components/runtime/RuntimeConfigScript';
import DeploymentVersionWatcher from '@/components/version/DeploymentVersionWatcher';
import { readGoogleSignInAvailableFromEnv } from '@/lib/runtime-config/google-sign-in-availability';
import { readMagicLinkAvailableFromEnv } from '@/lib/runtime-config/magic-link-availability';
import AppIntlProvider from '../i18n/AppIntlProvider';

const { name, description } = metadataHelper;
const pwaConfig = createPwaMetadata('app');

export const metadata: Metadata = createAppMetadata({
  description,
  metadataBase: 'https://cdn.genfeed.ai',
  // The studio is an authenticated product surface — only the marketing site
  // (apps/marketing) is meant to rank. Every route inherits this unless it
  // declares its own `robots`.
  overrides: {
    robots: {
      follow: false,
      index: false,
    },
  },
  pwaMetadata: pwaConfig.metadata,
  title: name,
});

export const viewport: Viewport = pwaConfig.viewport;

function createRuntimeConfigScript(): string {
  const config = {
    apiEndpoint: process.env.NEXT_PUBLIC_API_ENDPOINT,
    ...(process.env.GENFEED_RUNTIME_CONFIG_ENDPOINT === '1'
      ? {}
      : {
          betterAuthEnabled: isBetterAuthEnabled(),
          isGoogleSignInAvailable: readGoogleSignInAvailableFromEnv(),
          isMagicLinkAvailable: readMagicLinkAvailableFromEnv(),
        }),
  };

  return `globalThis.__GENFEED_RUNTIME_CONFIG__=Object.assign(${JSON.stringify(
    config,
  ).replaceAll('<', '\\u003c')}, globalThis.__GENFEED_RUNTIME_CONFIG__||{});`;
}

export default function RootLayout({ children }: LayoutProps) {
  return (
    <AppHtmlDocument
      initialTheme={DEFAULT_THEME}
      fontVariables={fontVariables}
      bodyClassName="gf-app gf-studio-app"
      lang={DEFAULT_LOCALE}
      isTranslatable={false}
      googleTagManagerId={GOOGLE_TAG_MANAGER_ID}
      head={
        <>
          <RuntimeConfigScript source={createRuntimeConfigScript()} />
          {process.env.GENFEED_RUNTIME_CONFIG_ENDPOINT === '1' && (
            <script src="/runtime-config.js" />
          )}
        </>
      }
    >
      {/* The root client module carries the shared offline catalog. Route areas
          receive their selected pages; server translations still use request.ts.
          It resolves the viewer's time zone itself instead of taking the
          server's zone (UTC on Vercel). */}
      <AppIntlProvider locale={DEFAULT_LOCALE}>
        <AppProviders
          initialTheme={DEFAULT_THEME}
          storageKey={THEME_STORAGE_KEY}
        >
          <AnalyticsAnonymousSessionSync />
          {/* These two read the pathname, which is only known per request, and
              render nothing. Their own boundary keeps the pages below from
              being switched to client rendering, which a boundary around the
              whole tree did (#10886). Each route group owns the boundary for
              the readers inside it. */}
          <Suspense fallback={null}>
            <AppContextSync />
            <DesktopDragStrip />
          </Suspense>
          <DeploymentVersionWatcher />
          <AppConsentManager />
          <ServiceWorkerRegistrar />
          {children}
        </AppProviders>
      </AppIntlProvider>
    </AppHtmlDocument>
  );
}
