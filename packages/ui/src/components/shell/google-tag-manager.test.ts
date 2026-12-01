import { JSDOM } from 'jsdom';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildGoogleTagManagerNoscriptMarkup,
  buildGoogleTagManagerScript,
  GOOGLE_TAG_MANAGER_ID,
  pushGoogleTagManagerEvent,
} from './google-tag-manager';

function runLoader(containerId: string) {
  const dom = new JSDOM(
    '<!doctype html><html><head></head><body></body></html>',
    {
      runScripts: 'outside-only',
      url: 'https://genfeed.ai',
    },
  );
  dom.window.document.head.appendChild(
    dom.window.document.createElement('script'),
  );
  dom.window.eval(buildGoogleTagManagerScript(containerId));
  return dom;
}

describe('buildGoogleTagManagerScript', () => {
  it('denies all four consent types before the container starts', () => {
    const dom = runLoader(GOOGLE_TAG_MANAGER_ID);
    const layer = (
      dom.window as unknown as { dataLayer: object[] }
    ).dataLayer.map((entry) =>
      'length' in entry ? Array.from(entry as ArrayLike<unknown>) : entry,
    );

    expect(layer[0]).toEqual([
      'consent',
      'default',
      {
        ad_personalization: 'denied',
        ad_storage: 'denied',
        ad_user_data: 'denied',
        analytics_storage: 'denied',
      },
    ]);
    expect(layer[1]).toEqual(['set', 'url_passthrough', true]);
    expect(layer[2]).toEqual(['set', 'ads_data_redaction', true]);
    expect(layer[3]).toMatchObject({ event: 'gtm.js' });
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
