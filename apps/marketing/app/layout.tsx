import './styles.css';

import { stringifyJsonLd } from '@data/json-ld';
import { buildGenfeedOrganizationJsonLd } from '@data/organization-jsonld';
import { fontVariables } from '@genfeedai/fonts';
import { cdnAsset } from '@helpers/media/cdn/cdn.helper';
import { metadata as metadataHelper } from '@helpers/media/metadata/metadata.helper';
import type { LayoutProps } from '@props/layout/layout.props';
import AppProviders from '@ui/providers/AppProviders';
import AppHtmlDocument from '@ui/shell/AppHtmlDocument';
import GoogleTagManager from '@ui/shell/GoogleTagManager';
import { GOOGLE_TAG_MANAGER_ID } from '@ui/shell/google-tag-manager';
import { createAppMetadata } from '@ui/shell/metadata';
import AgentConnectLauncher from '@web-components/agent-connect/AgentConnectLauncher';
import LocalizedConsentManager from '@web-components/shell/LocalizedConsentManager';
import PublicPageTags from '@web-components/shell/PublicPageTags';
import type { Viewport } from 'next';
import { Suspense } from 'react';

const { name, description, url, cards } = metadataHelper;

/**
 * The marketing site renders dark only. Without a theme colour the phone's
 * browser chrome stays light above a black page — a bright band on every
 * screen.
 */
export const viewport: Viewport = {
  colorScheme: 'dark',
  themeColor: '#000000',
};

export const metadata = createAppMetadata({
  description,
  metadataBase: 'https://genfeed.ai',
  overrides: {
    keywords:
      'genfeed,genfeed.ai,AI content agent,AI content generation,AI video generator,content marketing platform,content analytics',
    openGraph: {
      description,
      images: {
        alt: 'Genfeed.ai - the content agent for your brand',
        height: 630,
        type: 'image/png',
        url: cards.default,
        width: 1200,
      },
      siteName: name,
      title: name,
      type: 'website',
      url,
    },
    twitter: {
      card: 'summary_large_image',
      creator: '@genfeedai',
      creatorId: '1928229187782848512',
      description,
      images: [cards.default],
      site: url,
      title: name,
    },
  },
  title: name,
});

const organizationJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  contactPoint: {
    '@type': 'ContactPoint',
    contactType: 'customer service',
    email: 'hello@genfeed.ai',
  },
  description,
  founder: {
    '@type': 'Person',
    name: 'Vincent Tellier',
    sameAs: [
      'https://x.com/VincentShipsIt',
      'https://www.linkedin.com/in/vincentshipsit',
      'https://github.com/VincentShipsIt',
    ],
  },
  foundingDate: '2026',
  knowsAbout: [
    'AI content generation',
    'AI video generation',
    'multi-platform publishing',
    'content analytics',
    'content marketing',
  ],
  logo: cdnAsset('/assets/branding/logo.jpg'),
  name: 'Genfeed',
  sameAs: [
    'https://x.com/genfeedai',
    'https://linkedin.com/company/genfeedai',
    'https://github.com/genfeedai',
    'https://youtube.com/@genfeedai',
    'https://instagram.com/genfeedai',
    'https://tiktok.com/@genfeedai',
  ],
  url: 'https://genfeed.ai',
};

const websiteJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  description,
  name: 'Genfeed.ai',
  publisher: buildGenfeedOrganizationJsonLd(),
  url: 'https://genfeed.ai',
};

const layoutHead = (
  <>
    <script type="application/ld+json">
      {stringifyJsonLd(organizationJsonLd)}
    </script>
    <script type="application/ld+json">{stringifyJsonLd(websiteJsonLd)}</script>
  </>
);

export default function RootLayout({ children }: LayoutProps) {
  return (
    <AppHtmlDocument
      initialTheme="dark"
      fontVariables={fontVariables}
      bodyClassName="gf-app flex flex-col"
      head={layoutHead}
    >
      <Suspense fallback={null}>
        <PublicPageTags>
          <GoogleTagManager containerId={GOOGLE_TAG_MANAGER_ID} />
        </PublicPageTags>
      </Suspense>
      <AppProviders>
        {children}
        <AgentConnectLauncher />
        <LocalizedConsentManager />
      </AppProviders>
    </AppHtmlDocument>
  );
}
