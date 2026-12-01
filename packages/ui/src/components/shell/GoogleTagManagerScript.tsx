'use client';

import { isSaaS } from '@genfeedai/config/deployment';
import Script from 'next/script';
import { useSyncExternalStore } from 'react';
import { buildGoogleTagManagerScript } from './google-tag-manager';

interface GoogleTagManagerScriptProps {
  containerId: string;
}

const subscribe = () => () => {};
const getServerSnapshot = () => false;

/**
 * Loads the container in the browser, and only on Genfeed Cloud: the hostname
 * decides, so self-hosted (Community) and desktop builds never request a
 * Google script. The server render is empty, which keeps hydration stable.
 */
export default function GoogleTagManagerScript({
  containerId,
}: GoogleTagManagerScriptProps) {
  const isCloud = useSyncExternalStore(subscribe, isSaaS, getServerSnapshot);

  if (!isCloud) {
    return null;
  }

  return (
    <Script
      // biome-ignore lint/security/noDangerouslySetInnerHtml: trusted script built from a validated container id
      dangerouslySetInnerHTML={{
        __html: buildGoogleTagManagerScript(containerId),
      }}
      id="google-tag-manager"
      strategy="afterInteractive"
    />
  );
}
