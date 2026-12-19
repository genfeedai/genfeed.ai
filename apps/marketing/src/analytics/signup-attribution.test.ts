// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  __resetSignupAttributionForTests,
  captureSignupFirstTouch,
  decorateSignupLink,
  initSignupAttribution,
} from './signup-attribution';

vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: { apps: { app: 'https://app.genfeed.ai' } },
}));

const APP_ORIGIN = 'https://app.genfeed.ai';

function anchor(href: string): HTMLAnchorElement {
  const element = document.createElement('a');
  element.href = href;
  return element;
}

describe('captureSignupFirstTouch', () => {
  it('records UTM tags, the external referrer and the landing path', () => {
    expect(
      captureSignupFirstTouch(
        {
          hostname: 'genfeed.ai',
          pathname: '/use-cases/creators',
          search: '?utm_source=Newsletter&utm_term=private',
        },
        'https://www.google.com/',
      ),
    ).toEqual({
      landingPath: '/use-cases/creators',
      referrerDomain: 'google.com',
      utmSource: 'newsletter',
    });
  });

  it('ignores an internal referrer', () => {
    expect(
      captureSignupFirstTouch(
        { hostname: 'genfeed.ai', pathname: '/pricing', search: '' },
        'https://genfeed.ai/',
      ),
    ).toEqual({ landingPath: '/pricing' });
  });

  it.each([
    '/u/acme/invite/key',
    '/creator-profile/acme/invite/key',
    '/@acme/invite/key',
    '/christmas/film/key',
    '/de/christmas/photos/key',
    '/fr/wedding/film/key',
    '/wedding/thanks',
  ])('records no landing path on the private page %s', (pathname) => {
    expect(
      captureSignupFirstTouch(
        { hostname: 'genfeed.ai', pathname, search: '?utm_source=google' },
        '',
      ),
    ).toEqual({ utmSource: 'google' });
  });

  it('keeps a referral code off the attribution record', () => {
    expect(
      captureSignupFirstTouch(
        {
          hostname: 'genfeed.ai',
          pathname: '/',
          search: '?ref=ABCDEF23JKMN',
        },
        '',
      ),
    ).toEqual({ landingPath: '/' });
  });
});

describe('decorateSignupLink', () => {
  it('adds attribution to an app sign-up link and keeps its own params', () => {
    const link = anchor(`${APP_ORIGIN}/sign-up?plan=payg&utm_source=ads`);

    decorateSignupLink(
      link,
      { referrerDomain: 'chatgpt.com', utmSource: 'chatgpt' },
      APP_ORIGIN,
    );

    const url = new URL(link.href);
    expect(url.searchParams.get('plan')).toBe('payg');
    expect(url.searchParams.get('utm_source')).toBe('ads');
    expect(url.searchParams.get('signup_referrer')).toBe('chatgpt.com');
  });

  it('leaves login, other-app and marketing links untouched', () => {
    for (const href of [
      `${APP_ORIGIN}/login`,
      'https://genfeed.ai/sign-up',
      'https://docs.genfeed.ai/',
    ]) {
      const link = anchor(href);
      decorateSignupLink(link, { referrerDomain: 'chatgpt.com' }, APP_ORIGIN);
      expect(link.href).toBe(new URL(href).toString());
    }
  });
});

describe('initSignupAttribution', () => {
  afterEach(() => {
    __resetSignupAttributionForTests();
    document.body.innerHTML = '';
  });

  it('decorates a sign-up CTA when the visitor interacts with it', () => {
    window.history.replaceState(
      {},
      '',
      '/products/playground?utm_source=chatgpt',
    );
    initSignupAttribution();

    const link = anchor(`${APP_ORIGIN}/sign-up`);
    const label = document.createElement('span');
    link.append(label);
    document.body.append(link);
    link.addEventListener('click', (event) => event.preventDefault());

    label.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    const url = new URL(link.href);
    expect(url.searchParams.get('utm_source')).toBe('chatgpt');
    expect(url.searchParams.get('signup_landing')).toBe('/products/playground');
  });

  it('forwards a landing referral code onto the sign-up link', () => {
    window.history.replaceState({}, '', '/?ref=ABCDEF23JKMN');
    initSignupAttribution();

    const link = anchor(`${APP_ORIGIN}/sign-up`);
    document.body.append(link);
    link.addEventListener('click', (event) => event.preventDefault());
    link.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(new URL(link.href).searchParams.get('ref')).toBe('abcdef23jkmn');
  });

  it('does not replace a referral code the sign-up link already has', () => {
    window.history.replaceState({}, '', '/?ref=ABCDEF23JKMN');
    initSignupAttribution();

    const link = anchor(`${APP_ORIGIN}/sign-up?ref=FREND2345XYZ`);
    document.body.append(link);
    link.addEventListener('click', (event) => event.preventDefault());
    link.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(new URL(link.href).searchParams.get('ref')).toBe('FREND2345XYZ');
  });

  it('drops an invalid landing referral code', () => {
    window.history.replaceState({}, '', '/?ref=not+a+code');
    initSignupAttribution();

    const link = anchor(`${APP_ORIGIN}/sign-up`);
    document.body.append(link);
    link.addEventListener('click', (event) => event.preventDefault());
    link.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(new URL(link.href).searchParams.has('ref')).toBe(false);
  });

  describe('when client navigation brings the referral code', () => {
    function clickLink(href: string): HTMLAnchorElement {
      const link = anchor(href);
      document.body.append(link);
      link.addEventListener('click', (event) => event.preventDefault());
      link.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      return link;
    }

    function refOf(link: HTMLAnchorElement): string | null {
      return new URL(link.href).searchParams.get('ref');
    }

    it('forwards the code from a creator page that had none', () => {
      window.history.replaceState({}, '', '/@creator?utm_source=youtube');
      initSignupAttribution();

      clickLink('/?ref=ABCDEF23JKMN');
      window.history.pushState({}, '', '/?ref=ABCDEF23JKMN');
      const url = new URL(clickLink(`${APP_ORIGIN}/sign-up`).href);

      expect(url.searchParams.get('ref')).toBe('abcdef23jkmn');
      // The creator page stays the first touch.
      expect(url.searchParams.get('utm_source')).toBe('youtube');
      expect(url.searchParams.get('signup_landing')).toBe('/@creator');
    });

    it('remembers the code after the visitor moves on to another page', () => {
      window.history.replaceState({}, '', '/@creator');
      initSignupAttribution();

      window.history.pushState({}, '', '/?ref=ABCDEF23JKMN');
      clickLink('/pricing');
      window.history.pushState({}, '', '/pricing');

      expect(refOf(clickLink(`${APP_ORIGIN}/sign-up`))).toBe('abcdef23jkmn');
    });

    it('keeps the first valid code over a later one', () => {
      window.history.replaceState({}, '', '/?ref=ABCDEF23JKMN');
      initSignupAttribution();

      window.history.pushState({}, '', '/?ref=FREND2345XYZ');

      expect(refOf(clickLink(`${APP_ORIGIN}/sign-up`))).toBe('abcdef23jkmn');
    });

    it('rejects an invalid code and keeps a code the link already has', () => {
      window.history.replaceState({}, '', '/@creator');
      initSignupAttribution();

      window.history.pushState({}, '', '/?ref=not+a+code');
      expect(refOf(clickLink(`${APP_ORIGIN}/sign-up`))).toBeNull();

      window.history.pushState({}, '', '/?ref=ABCDEF23JKMN');
      expect(refOf(clickLink(`${APP_ORIGIN}/sign-up?ref=FREND2345XYZ`))).toBe(
        'FREND2345XYZ',
      );
    });
  });
});
