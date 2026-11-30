import type { ThemePreference } from '@genfeedai/contracts/constants';
import {
  DNS_PREFETCH_ORIGINS,
  PRECONNECT_ORIGINS,
} from '@ui/shell/resource-hints';
import { ThemeDocumentBootstrapScript } from '@ui/theme/ThemeBootstrapScript';
import type { ReactNode } from 'react';
import GoogleTagManager from './GoogleTagManager';

export interface AppHtmlDocumentProps {
  children: ReactNode;
  initialTheme: ThemePreference;
  fontVariables: string;
  bodyClassName?: string;
  /** Origins to open a full connection to before first paint. */
  preconnect?: readonly string[];
  /** Origins to resolve early without holding a socket open. */
  dnsPrefetch?: readonly string[];
  head?: ReactNode;
  /** Google Tag Manager container to install on Genfeed Cloud hosts. */
  googleTagManagerId?: string;
  lang?: string;
  /**
   * Set false for a surface React owns end to end. Browser page translation
   * rewrites text nodes into wrappers React does not know about, and the next
   * update throws `insertBefore ... not a child of this node`.
   */
  isTranslatable?: boolean;
}

export default function AppHtmlDocument({
  children,
  initialTheme,
  fontVariables,
  bodyClassName = 'gf-app',
  preconnect = PRECONNECT_ORIGINS,
  dnsPrefetch = DNS_PREFETCH_ORIGINS,
  head,
  googleTagManagerId,
  lang = 'en',
  isTranslatable = true,
}: AppHtmlDocumentProps) {
  const isSystemPreference = initialTheme === 'system';

  return (
    <html
      lang={lang}
      translate={isTranslatable ? undefined : 'no'}
      className={fontVariables}
      data-theme={isSystemPreference ? undefined : initialTheme}
      style={{
        colorScheme: isSystemPreference ? 'light dark' : initialTheme,
      }}
      // next-themes rewrites data-theme/style on the client before React
      // hydrates, so the server-rendered attributes legitimately differ.
      suppressHydrationWarning
    >
      {/* biome-ignore lint/style/noHeadElement: blocking theme bootstrap must execute in document head before first paint */}
      <head>
        {/*
          Connection hints go first so the browser starts DNS + TLS while it is
          still parsing the rest of the head. `crossOrigin` is required on the
          preconnect: our API and CDN are fetched with CORS, and a preconnect
          without it warms a different (non-anonymous) connection pool, so the
          handshake gets paid twice.
        */}
        {preconnect.map((origin) => (
          <link
            crossOrigin="anonymous"
            href={origin}
            key={origin}
            rel="preconnect"
          />
        ))}
        {dnsPrefetch.map((origin) => (
          <link href={origin} key={origin} rel="dns-prefetch" />
        ))}
        {isTranslatable ? null : <meta content="notranslate" name="google" />}
        {head}
        <ThemeDocumentBootstrapScript />
      </head>
      {/* The runtime bootstrap may add gf-desktop-shell before hydration. */}
      <body className={bodyClassName} suppressHydrationWarning>
        {googleTagManagerId ? (
          <GoogleTagManager containerId={googleTagManagerId} />
        ) : null}
        {children}
      </body>
    </html>
  );
}
