import { afterAll, beforeAll, expect, it } from 'vitest';
import { startTwins, type TwinsEngine } from '../../engine.js';
import { proxiedRequest } from '../../testing/proxy-client.js';
import { createSearchConsoleTwin } from './index.js';

let engine: TwinsEngine;
beforeAll(async () => {
  engine = await startTwins({ twins: [createSearchConsoleTwin()] });
});
afterAll(async () => {
  await engine.close();
});
it.each([
  ['article', 'PASS'],
  ['not-indexed', 'NEUTRAL'],
])('reports coverage for %s', async (path, verdict) => {
  const response = await proxiedRequest(
    engine,
    'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect',
    {
      method: 'POST',
      headers: {
        authorization: 'Bearer twin-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        siteUrl: 'sc-domain:example.com',
        inspectionUrl: `https://example.com/${path}`,
      }),
    },
  );
  expect(JSON.parse(response.body)).toMatchObject({
    inspectionResult: { indexStatusResult: { verdict } },
  });
});
