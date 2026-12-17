import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTwins, type TwinsEngine } from '../../engine.js';
import { proxiedRequest } from '../../testing/proxy-client.js';
import { UNROUTED_STATUS } from '../../twin.js';
import { createNewsFeedsTwin, NEWS_FEED_URLS } from './index.js';

const DAY_MS = 24 * 60 * 60 * 1000;

let engine: TwinsEngine;

beforeAll(async () => {
  engine = await startTwins({ twins: [createNewsFeedsTwin()] });
});

afterAll(async () => {
  await engine.close();
});

describe('News feeds twin', () => {
  it.each(NEWS_FEED_URLS)(
    'serves a story from the last day on %s',
    async (url) => {
      const response = await proxiedRequest(engine, url);

      expect(response.status).toBe(200);
      const published = /<pubDate>([^<]+)<\/pubDate>/u.exec(response.body)?.[1];
      expect(Date.now() - Date.parse(published ?? '')).toBeLessThan(DAY_MS);
      expect(response.body).toContain(`https://${new URL(url).hostname}/twin-`);
    },
  );

  it('leaves a path that is not a known feed unrouted', async () => {
    const response = await proxiedRequest(engine, 'https://variety.com/other');

    expect(response.status).toBe(UNROUTED_STATUS);
  });
});
