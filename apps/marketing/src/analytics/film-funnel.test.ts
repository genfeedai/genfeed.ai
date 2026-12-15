import { afterEach, describe, expect, it, vi } from 'vitest';

it.each([
  ['/christmas/start', true],
  ['/fr/valentines-day/start', true],
  ['/valentines-day/start?previewToken=secret', false],
  ['/valentines-day/film/secret', false],
  ['/wedding/start', false],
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
      const region = vi
        .fn()
        .mockResolvedValue(Response.json({ isConsentRequired: required }));
      vi.stubGlobal('fetch', region);
      const send = vi.fn();
      window.history.replaceState({}, '', '/de/christmas/photos/secret/film');
      withFilmConsent(send);
      expect(region).not.toHaveBeenCalled();
      window.history.replaceState(
        {},
        '',
        '/es/christmas/start?utm_source=secret',
      );
      withFilmConsent(send);
      expect(send).not.toHaveBeenCalled();
      await new Promise((resolve) => setImmediate(resolve));
      expect(region).toHaveBeenCalledWith('/api/consent-region', {
        referrerPolicy: 'no-referrer',
      });
      expect(send).toHaveBeenCalledTimes(required === false ? 1 : 0);
    },
  );
});
