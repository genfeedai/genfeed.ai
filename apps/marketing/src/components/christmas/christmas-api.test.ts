import { EVENT_PAGES } from '@genfeedai/contracts/constants';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  addEventLooks,
  EventApiError,
  fetchEventConfig,
  filmCheckout,
  getEventOrder,
  getFilm,
  startEventCheckout,
} from './christmas-api';

function respond(status: number, body?: unknown) {
  return vi.fn().mockResolvedValue(
    new Response(body === undefined ? null : JSON.stringify(body), {
      headers: { 'Content-Type': 'application/json' },
      status,
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Christmas events API client', () => {
  it('serves the config the API returns', async () => {
    const config = { ...EVENT_PAGES.christmas, label: 'From the API' };
    vi.stubGlobal('fetch', respond(200, config));

    expect((await fetchEventConfig('christmas')).label).toBe('From the API');
  });

  it('falls back to the shared config when the API cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    expect(await fetchEventConfig('christmas')).toEqual(EVENT_PAGES.christmas);

    vi.stubGlobal('fetch', respond(502));
    expect(await fetchEventConfig('christmas')).toEqual(EVENT_PAGES.christmas);
  });

  it('posts the order with the language and the ad tags', async () => {
    const fetchMock = respond(200, { url: 'https://checkout.example/s' });
    vi.stubGlobal('fetch', fetchMock);

    const result = await startEventCheckout({
      attribution: { utmSource: 'meta' },
      email: 'a@b.co',
      locale: 'fr',
      lookKeys: ['christmas-card'],
      photos: 3,
      slug: 'christmas',
      uploadId: 'up-1',
    });

    expect(result.url).toBe('https://checkout.example/s');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/public\/events\/christmas\/checkout$/);
    expect(init.credentials).toBe('include');
    expect(JSON.parse(String(init.body))).toEqual({
      attribution: { utmSource: 'meta' },
      email: 'a@b.co',
      locale: 'fr',
      lookKeys: ['christmas-card'],
      photos: 3,
      uploadId: 'up-1',
    });
  });

  it('sends consent cookies at film checkout and keeps the private receipt uncached', async () => {
    const checkout = respond(200, { url: 'https://checkout.example/s' });
    vi.stubGlobal('fetch', checkout);
    await filmCheckout('gift', 'classic', ['book']);
    const [url, init] = checkout.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/films\/gift\/checkout$/);
    expect(init.credentials).toBe('include');
    expect(JSON.parse(String(init.body))).toEqual({
      tier: 'classic',
      addons: ['book'],
    });

    const receipt = respond(200, { paid: true });
    vi.stubGlobal('fetch', receipt);
    await getFilm('gift', 'session+1');
    const [path, options] = receipt.mock.calls[0] as [string, RequestInit];
    expect(path).toMatch(/\/films\/gift\?session_id=session%2B1$/);
    expect(options.cache).toBe('no-store');
    expect(options.credentials).not.toBe('include');
  });

  it('sends the sign-in cookie when a further pack is bought', async () => {
    const fetchMock = respond(200, { url: 'https://checkout.example/s' });
    vi.stubGlobal('fetch', fetchMock);

    await addEventLooks('order-token', ['christmas-card'], 3, 'en');

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/orders\/order-token\/looks$/);
    expect(init.credentials).toBe('include');
  });

  it('tells a missing order from a failure by status', async () => {
    vi.stubGlobal('fetch', respond(404));
    await expect(getEventOrder('t')).rejects.toMatchObject({
      name: 'EventApiError',
      status: 404,
    });
    await expect(getEventOrder('t')).rejects.toBeInstanceOf(EventApiError);
  });

  it('surfaces EventApiError instead of SyntaxError when a 200 body is empty or truncated', async () => {
    vi.stubGlobal('fetch', respond(200));
    await expect(getEventOrder('t')).rejects.toBeInstanceOf(EventApiError);

    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(new Response('{"status":"paid', { status: 200 })),
    );
    await expect(getEventOrder('t')).rejects.toMatchObject({
      name: 'EventApiError',
      status: 200,
    });
  });

  it('falls back to the shared config when the config response body is empty', async () => {
    vi.stubGlobal('fetch', respond(200));
    expect(await fetchEventConfig('christmas')).toEqual(EVENT_PAGES.christmas);
  });
});
