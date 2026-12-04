import { createServer } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTwins, type TwinsEngine } from '../../engine.js';
import { proxiedRequest } from '../../testing/proxy-client.js';
import { createStorageTwin } from './index.js';

const S3 = 'https://s3.us-west-1.amazonaws.com';
const KEY = 'ingredients/images/one.png';

let engine: TwinsEngine;

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address() as { port: number };
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

let cdnPort: number;

beforeAll(async () => {
  cdnPort = await freePort();
  engine = await startTwins({
    directListeners: [
      { host: 'cdn.genfeed.ai', port: cdnPort, twin: 'storage' },
    ],
    twins: [
      createStorageTwin({
        fixtures: [
          {
            body: Buffer.from('fixture-bytes'),
            contentType: 'image/png',
            key: 'twin-media/image.png',
          },
        ],
      }),
    ],
  });
});

afterAll(async () => {
  await engine.close();
});

function put(path: string, body: string, contentType = 'image/png') {
  return proxiedRequest(engine, `${S3}/${path}`, {
    body,
    headers: { 'content-type': contentType },
    method: 'PUT',
  });
}

describe('Storage twin', () => {
  it('stores an object and serves it from S3 and from the CDN host', async () => {
    const stored = await put(`cdn.genfeed.ai/${KEY}`, 'png-bytes');
    expect(stored.status).toBe(200);
    expect(stored.headers.etag).toMatch(/^"[0-9a-f]{32}"$/u);

    const direct = await proxiedRequest(engine, `${S3}/cdn.genfeed.ai/${KEY}`);
    expect(direct.body).toBe('png-bytes');
    expect(direct.headers['content-type']).toBe('image/png');

    const cdn = await proxiedRequest(engine, `https://cdn.genfeed.ai/${KEY}`);
    expect(cdn.status).toBe(200);
    expect(cdn.body).toBe('png-bytes');
  });

  it('answers NoSuchKey and keeps the CDN read only', async () => {
    const missing = await proxiedRequest(engine, `${S3}/cdn.genfeed.ai/none`);
    expect(missing.status).toBe(404);
    expect(missing.body).toContain('<Code>NoSuchKey</Code>');
    const write = await proxiedRequest(engine, 'https://cdn.genfeed.ai/x', {
      body: 'x',
      method: 'PUT',
    });
    expect(write.status).toBe(403);
  });

  it('serves ranges, heads, lists and deletes', async () => {
    await put('b1/prefix/a.txt', '0123456789', 'text/plain');
    const range = await proxiedRequest(engine, `${S3}/b1/prefix/a.txt`, {
      headers: { range: 'bytes=2-4' },
    });
    expect(range.status).toBe(206);
    expect(range.body).toBe('234');
    const head = await proxiedRequest(engine, `${S3}/b1/prefix/a.txt`, {
      method: 'HEAD',
    });
    expect(head.headers['content-length']).toBe('10');
    const list = await proxiedRequest(
      engine,
      `${S3}/b1?list-type=2&prefix=prefix/`,
    );
    expect(list.body).toContain('<Key>prefix/a.txt</Key>');
    const removed = await proxiedRequest(engine, `${S3}/b1/prefix/a.txt`, {
      method: 'DELETE',
    });
    expect(removed.status).toBe(204);
    const gone = await proxiedRequest(engine, `${S3}/b1/prefix/a.txt`);
    expect(gone.status).toBe(404);
  });

  it('joins a multipart upload in part order', async () => {
    const start = await proxiedRequest(engine, `${S3}/b2/big.bin?uploads`, {
      method: 'POST',
    });
    const uploadId = /<UploadId>([^<]+)<\/UploadId>/u.exec(start.body)?.[1];
    expect(uploadId).toBeTruthy();
    await proxiedRequest(
      engine,
      `${S3}/b2/big.bin?partNumber=2&uploadId=${uploadId}`,
      { body: 'world', method: 'PUT' },
    );
    await proxiedRequest(
      engine,
      `${S3}/b2/big.bin?partNumber=1&uploadId=${uploadId}`,
      { body: 'hello ', method: 'PUT' },
    );
    const done = await proxiedRequest(
      engine,
      `${S3}/b2/big.bin?uploadId=${uploadId}`,
      {
        method: 'POST',
      },
    );
    expect(done.status).toBe(200);
    const read = await proxiedRequest(engine, `${S3}/b2/big.bin`);
    expect(read.body).toBe('hello world');
  });

  it('serves a seeded fixture straight from the direct CDN port', async () => {
    const response = await fetch(
      `http://127.0.0.1:${cdnPort}/twin-media/image.png`,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(await response.text()).toBe('fixture-bytes');
  });

  it('puts the seeded fixtures back after a reset', async () => {
    await put('cdn.genfeed.ai/extra.txt', 'x', 'text/plain');
    await engine.reset();
    const gone = await proxiedRequest(engine, `${S3}/cdn.genfeed.ai/extra.txt`);
    expect(gone.status).toBe(404);
    const seeded = await proxiedRequest(
      engine,
      'https://cdn.genfeed.ai/twin-media/image.png',
    );
    expect(seeded.body).toBe('fixture-bytes');
  });
});
