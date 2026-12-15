import { afterEach, describe, expect, it, vi } from 'vitest';

it.each([
  ['/christmas/start', true],
  ['/fr/valentines-day/start', true],
  ['/valentines-day/start?previewToken=secret', false],
  ['/valentines-day/film/secret', false],
  ['/wedding/start', true],
  ['/es/eid-al-fitr/start/', true],
  ['/halloween/start', false],
])('treats %s as a public film start: %s', async (path, expected) => {
  const { isPublicFilmStart } = await import('./film-funnel');
  window.history.replaceState({}, '', path);
  expect(isPublicFilmStart()).toBe(expected);
  window.history.replaceState({}, '', '/');
});

describe('public film analytics without a consent cookie', () => {
  afterEach(() => {
    window.history.replaceState({}, '', '/');
    vi.unstubAllGlobals();
  });
  it.each([true, false, undefined])(
    'respects the region endpoint when isConsentRequired is %s',
    async (required) => {
      vi.resetModules();
      const { withFilmConsent } = await import('./film-funnel');
      const requests: { policy: string | undefined; url: string }[] = [];
      vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
        requests.push({ policy: init?.referrerPolicy, url });
        return Response.json({ isConsentRequired: required });
      });
      const sent: string[] = [];
      const send = () => sent.push(window.location.pathname);
      window.history.replaceState({}, '', '/de/christmas/photos/secret/film');
      withFilmConsent(send);
      expect(requests).toEqual([]);
      window.history.replaceState(
        {},
        '',
        '/es/christmas/start?utm_source=secret',
      );
      withFilmConsent(send);
      expect(sent).toEqual([]);
      await new Promise((resolve) => setImmediate(resolve));
      expect(requests).toEqual([
        { policy: 'no-referrer', url: '/api/consent-region' },
      ]);
      expect(sent).toEqual(required === false ? ['/es/christmas/start'] : []);
    },
  );
});
