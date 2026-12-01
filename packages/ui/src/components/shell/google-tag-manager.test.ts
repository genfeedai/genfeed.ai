import { JSDOM } from 'jsdom';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildGoogleTagManagerNoscriptMarkup,
  buildGoogleTagManagerScript,
  GOOGLE_TAG_MANAGER_ID,
  pushGoogleTagManagerEvent,
} from './google-tag-manager';

function runLoader(containerId: string, cookie?: string) {
  const dom = new JSDOM(
    '<!doctype html><html><head></head><body></body></html>',
    {
      runScripts: 'outside-only',
      url: 'https://genfeed.ai',
    },
  );
  if (cookie) {
    dom.window.document.cookie = cookie;
  }
  dom.window.document.head.appendChild(
    dom.window.document.createElement('script'),
  );
  dom.window.eval(buildGoogleTagManagerScript(containerId));
  return dom;
}

function readLayer(dom: JSDOM): unknown[] {
  return (dom.window as unknown as { dataLayer: object[] }).dataLayer.map(
    (entry) =>
      'length' in entry ? Array.from(entry as ArrayLike<unknown>) : entry,
  );
}

describe('buildGoogleTagManagerScript', () => {
  it('denies all four consent types in the EEA, UK and Switzerland, and grants elsewhere, before the container starts', () => {
    const layer = readLayer(runLoader(GOOGLE_TAG_MANAGER_ID));

    expect(layer[0]).toEqual([
      'consent',
      'default',
      expect.objectContaining({
        ad_personalization: 'denied',
        ad_storage: 'denied',
        ad_user_data: 'denied',
        analytics_storage: 'denied',
        region: expect.arrayContaining(['DE', 'FR', 'MT', 'GB', 'CH']),
      }),
    ]);
    expect(layer[1]).toEqual([
      'consent',
      'default',
      {
        ad_personalization: 'granted',
        ad_storage: 'granted',
        ad_user_data: 'granted',
        analytics_storage: 'granted',
      },
    ]);
    expect(layer[2]).toEqual(['set', 'url_passthrough', true]);
    expect(layer[3]).toEqual(['set', 'ads_data_redaction', true]);
    expect(layer[4]).toMatchObject({ event: 'gtm.js' });
  });

  it('restores an earlier answer before the container starts', () => {
    const layer = readLayer(
      runLoader(GOOGLE_TAG_MANAGER_ID, 'genfeed_consent=granted'),
    );

    expect(layer[2]).toEqual([
      'consent',
      'update',
      {
        ad_personalization: 'granted',
        ad_storage: 'granted',
        ad_user_data: 'granted',
        analytics_storage: 'granted',
      },
    ]);
  });

  it('loads the container from Google with its id', () => {
    const dom = runLoader('GTM-ABC123');
    const loader = Array.from(dom.window.document.scripts).find((script) =>
      script.src.includes('googletagmanager.com'),
    );

    expect(loader?.src).toBe(
      'https://www.googletagmanager.com/gtm.js?id=GTM-ABC123',
    );
    expect(loader?.async).toBe(true);
  });

  it('refuses an id that is not a container id', () => {
    expect(() => buildGoogleTagManagerScript("GTM-1');alert(1);//")).toThrow(
      'Invalid Google Tag Manager container id',
    );
    expect(() => buildGoogleTagManagerNoscriptMarkup('G-ABC')).toThrow(
      'Invalid Google Tag Manager container id',
    );
  });
});

describe('pushGoogleTagManagerEvent', () => {
  afterEach(() => {
    window.dataLayer = undefined;
  });

  it('queues the event without undefined properties', () => {
    pushGoogleTagManagerEvent('signup_completed', {
      hasPlanIntent: true,
      trackingName: undefined,
    });

    expect(window.dataLayer).toEqual([
      { event: 'signup_completed', hasPlanIntent: true },
    ]);
  });
});
