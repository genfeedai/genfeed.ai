import { vi } from 'vitest';

export const API_URL = 'https://api.example.test/v1';
export const API_KEY = 'gf_test_key';

export interface ApiRequest {
  authorization: string | null;
  body?: unknown;
  method: string;
  path: string;
  query: Record<string, string>;
}

/** Answers one request. Anything it does not know is a 404, as on the real API. */
export type ApiHandler = (request: ApiRequest) => Response | Promise<Response> | undefined;

export function reply(body: unknown, init?: ResponseInit): Response {
  return Response.json(body, init);
}

export function resource<T extends { id: string }>(type: string, { id, ...attributes }: T) {
  return { attributes, id, type };
}

/**
 * A Genfeed API behind the global `fetch`: the real client, serializer and
 * credentials run, and only the network is replaced.
 */
export function serveApi(handler: ApiHandler): { requests: ApiRequest[] } {
  const requests: ApiRequest[] = [];

  vi.stubEnv('GENFEED_API_KEY', API_KEY);
  vi.stubEnv('GENFEED_API_URL', API_URL);
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const text = await request.text();
    const received: ApiRequest = {
      authorization: request.headers.get('authorization'),
      ...(text ? { body: JSON.parse(text) } : {}),
      method: request.method,
      path: url.href.slice(API_URL.length).split('?')[0],
      query: Object.fromEntries(url.searchParams),
    };
    requests.push(received);

    const answer = Promise.resolve(
      handler(received) ?? reply({ message: 'Not found' }, { status: 404 })
    );
    return Promise.race([
      answer,
      new Promise<never>((_, reject) => {
        const abort = () => reject(request.signal.reason);
        if (request.signal.aborted) abort();
        request.signal.addEventListener('abort', abort);
      }),
    ]);
  });

  return { requests };
}
