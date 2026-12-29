import { describe, expect, it } from 'vitest';
import { stripPrivatePaths } from './strip-private-paths';

describe('stripPrivatePaths', () => {
  it.each([
    '/christmas/film/key',
    '/fr/wedding/photos/key',
    '/u/acme/invite/key',
    '/@acme/invite/key',
  ])('keeps a server error on %s without its path', (path) => {
    const event = stripPrivatePaths({
      contexts: {
        nextjs: {
          request_path: path,
          route_type: 'render',
          router_path: '/route/[token]',
        },
      },
      message: 'Render failed',
      request: {
        headers: {
          accept: 'text/html',
          referer: `https://genfeed.ai${path}`,
        },
        method: 'GET',
        query_string: 'session_id=key',
        url: `https://genfeed.ai${path}`,
      },
    });

    expect(event).toEqual({
      contexts: {
        nextjs: { route_type: 'render', router_path: '/route/[token]' },
      },
      message: 'Render failed',
      request: { headers: { accept: 'text/html' }, method: 'GET' },
    });
  });

  it('drops the breadcrumbs that name a private page', () => {
    const event = stripPrivatePaths({
      breadcrumbs: [
        { data: { url: 'https://api.test/v1/public/previews/key' } },
        { message: 'GET /@acme/invite/key' },
        { data: { url: 'https://api.test/v1/public/brands' } },
      ],
    });

    expect(event.breadcrumbs).toEqual([
      { data: { url: 'https://api.test/v1/public/brands' } },
    ]);
  });

  it('leaves a public page as it is', () => {
    const event = {
      contexts: { nextjs: { request_path: '/pricing' } },
      request: {
        headers: { referer: 'https://genfeed.ai/christmas' },
        query_string: 'plan=payg',
        url: 'https://genfeed.ai/pricing',
      },
    };

    expect(stripPrivatePaths(structuredClone(event))).toEqual(event);
  });
});
