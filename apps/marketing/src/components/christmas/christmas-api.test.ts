import { EVENT_PAGES } from '@genfeedai/contracts/constants';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  claimEventOrder,
  EventApiError,
  fetchEventConfig,
  getEventOrder,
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
      slug: 'christmas',
      uploadId: 'up-1',
    });

    expect(result.url).toBe('https://checkout.example/s');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/public\/events\/christmas\/checkout$/);
    expect(JSON.parse(String(init.body))).toEqual({
      attribution: { utmSource: 'meta' },
      email: 'a@b.co',
      locale: 'fr',
      lookKeys: ['christmas-card'],
      uploadId: 'up-1',
    });
  });

  it('tells a missing order from a failure by status', async () => {
    vi.stubGlobal('fetch', respond(404));
    await expect(getEventOrder('t')).rejects.toMatchObject({
      name: 'EventApiError',
      status: 404,
    });
    await expect(getEventOrder('t')).rejects.toBeInstanceOf(EventApiError);
  });

  it('reads a claim as the masked address the link was emailed to', async () => {
    vi.stubGlobal('fetch', respond(404));
    expect(await claimEventOrder('t')).toBeNull();

    vi.stubGlobal('fetch', respond(200, { emailMasked: 'b***@example.com' }));
    expect(await claimEventOrder('t')).toEqual({
      emailMasked: 'b***@example.com',
    });

    vi.stubGlobal('fetch', respond(500));
    await expect(claimEventOrder('t')).rejects.toBeInstanceOf(EventApiError);
  });
});
