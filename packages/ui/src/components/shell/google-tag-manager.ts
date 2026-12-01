import { CONSENT_COOKIE_NAME, CONSENT_REGION_COUNTRIES } from './consent';

/**
 * Google Tag Manager for the hosted Genfeed Cloud sites (genfeed.ai and
 * app.genfeed.ai), used to measure Google Ads campaigns.
 *
 * Consent Mode v2 starts with every storage type denied, so the container sets
 * no cookie until a consent mechanism grants one. `url_passthrough` keeps the
 * ad click id in links across pages in the meantime, and `ads_data_redaction`
 * strips it from Google Ads requests while `ad_storage` is denied.
 */
export const GOOGLE_TAG_MANAGER_ID = 'GTM-NZDVP7H8';

const GOOGLE_TAG_MANAGER_ID_PATTERN = /^GTM-[A-Z0-9]+$/;

const DATA_LAYER_NAME = 'dataLayer';

type DataLayerValue = boolean | number | string | undefined;

declare global {
  interface Window {
    dataLayer?: Array<Record<string, unknown>>;
  }
}

/**
 * The container loader with the consent defaults ahead of it, as one inline
 * script, so the defaults always run before any tag can fire.
 */
export function buildGoogleTagManagerScript(containerId: string): string {
  if (!GOOGLE_TAG_MANAGER_ID_PATTERN.test(containerId)) {
    throw new Error(`Invalid Google Tag Manager container id: ${containerId}`);
  }

  return `window.${DATA_LAYER_NAME}=window.${DATA_LAYER_NAME}||[];
function gtag(){${DATA_LAYER_NAME}.push(arguments);}
gtag('consent','default',{ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied',analytics_storage:'denied',region:${JSON.stringify(CONSENT_REGION_COUNTRIES)}});
gtag('consent','default',{ad_storage:'granted',ad_user_data:'granted',ad_personalization:'granted',analytics_storage:'granted'});
try{var m=document.cookie.match(/(?:^|; )${CONSENT_COOKIE_NAME}=(granted|denied)(?:;|$)/);if(m){gtag('consent','update',{ad_storage:m[1],ad_user_data:m[1],ad_personalization:m[1],analytics_storage:m[1]});}}catch(e){}
gtag('set','url_passthrough',true);
gtag('set','ads_data_redaction',true);
(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','${DATA_LAYER_NAME}','${containerId}');`;
}

/**
 * Google's `<noscript>` iframe, verbatim. The iframe is `display:none`, so it
 * is outside the accessibility tree and carries no visible copy.
 */
export function buildGoogleTagManagerNoscriptMarkup(
  containerId: string,
): string {
  if (!GOOGLE_TAG_MANAGER_ID_PATTERN.test(containerId)) {
    throw new Error(`Invalid Google Tag Manager container id: ${containerId}`);
  }

  return `<iframe src="https://www.googletagmanager.com/ns.html?id=${containerId}" height="0" width="0" style="display:none;visibility:hidden"></iframe>`;
}

/**
 * Push a conversion event to the data layer for GTM triggers. Properties must
 * be bounded, code-authored values, never visitor input. Pushing before the
 * container loads is safe: GTM replays the queue when it starts.
 */
export function pushGoogleTagManagerEvent(
  event: string,
  properties: Readonly<Record<string, DataLayerValue>> = {},
): void {
  if (typeof window === 'undefined') {
    return;
  }

  const definedProperties = Object.fromEntries(
    Object.entries(properties).filter(([, value]) => value !== undefined),
  );

  window.dataLayer = window.dataLayer ?? [];
  window.dataLayer.push({ ...definedProperties, event });
}
