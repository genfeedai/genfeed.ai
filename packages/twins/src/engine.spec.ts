import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTwins, type TwinsEngine } from './engine.js';
import { type DemoState, demoTwin } from './testing/demo-twin.js';
import { proxiedRequest } from './testing/proxy-client.js';
import { defineTwin } from './twin.js';

const fixturesDirectory = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../fixtures/media',
);

let engine: TwinsEngine;

beforeAll(async () => {
  engine = await startTwins({ fixturesDirectory, twins: [demoTwin] });
});

afterAll(async () => {
  await engine.close();
});

beforeEach(async () => {
  await engine.reset();
});

function createWidget(name: string) {
  return proxiedRequest(engine, 'https://api.demo.example.com/v1/widgets', {
    body: JSON.stringify({ name }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });
}

describe('twins engine', () => {
  it('answers a host with a twin from its state', async () => {
    const created = await createWidget('first');
    const read = await proxiedRequest(
      engine,
      'https://api.demo.example.com/v1/widgets/wid_1',
    );

    expect(created.status).toBe(201);
    expect(JSON.parse(read.body)).toEqual({ id: 'wid_1', name: 'first' });
    expect(engine.state<DemoState>('demo')?.widgets).toHaveLength(1);
  });

  it('tells the twin which provider host the app called', async () => {
    const origin = await proxiedRequest(
      engine,
      'https://api.demo.example.com/v1/origin',
    );

    expect(JSON.parse(origin.body)).toEqual({ host: 'api.demo.example.com' });
  });

  it('keeps a 404 a route returns for a missing resource', async () => {
    const missing = await proxiedRequest(
      engine,
      'https://api.demo.example.com/v1/widgets/wid_9',
    );

    expect(missing.status).toBe(404);
    expect(engine.unmatched()).toHaveLength(0);
  });

  it('answers 599 for a host with no twin and lists it', async () => {
    const response = await proxiedRequest(
      engine,
      'https://api.unknown.example.com/v1/things?page=2',
    );

    expect(response.status).toBe(599);
    expect(JSON.parse(response.body)).toMatchObject({
      error: 'twin_not_found',
      host: 'api.unknown.example.com',
    });
    expect(engine.unmatched()).toMatchObject([
      {
        host: 'api.unknown.example.com',
        path: '/v1/things',
        query: '?page=2',
        status: 599,
        twin: null,
      },
    ]);
  });

  it('answers 599 for a path a twin has no route for', async () => {
    const response = await proxiedRequest(
      engine,
      'https://api.demo.example.com/v1/gadgets',
    );

    expect(response.status).toBe(599);
    expect(JSON.parse(response.body)).toMatchObject({
      error: 'twin_route_not_implemented',
      twin: 'demo',
    });
  });

  it('journals the request and redacts credentials', async () => {
    await proxiedRequest(engine, 'https://api.demo.example.com/v1/widgets', {
      body: JSON.stringify({ name: 'secretless' }),
      headers: {
        authorization: 'Bearer should-never-be-kept',
        'content-type': 'application/json',
      },
      method: 'POST',
    });

    const [entry] = engine.journal({ twin: 'demo' });
    expect(entry).toMatchObject({
      host: 'api.demo.example.com',
      method: 'POST',
      path: '/v1/widgets',
      requestBody: '{"name":"secretless"}',
      status: 201,
      twin: 'demo',
    });
    expect(entry.requestHeaders.authorization).toBe('redacted');
  });

  it('serves fixture files from the media host and refuses paths outside', async () => {
    const found = await proxiedRequest(
      engine,
      'https://media.example.com/hello.txt',
    );
    const escaped = await proxiedRequest(
      engine,
      'https://media.example.com/..%2Fpackage.json',
    );

    expect(found.status).toBe(200);
    expect(found.headers['content-type']).toBe('text/plain; charset=utf-8');
    expect(found.body).toBe('fixture\n');
    expect(escaped.status).toBe(400);
  });

  it('clears state and journal on reset', async () => {
    await createWidget('gone');
    await proxiedRequest(engine, 'https://api.unknown.example.com/');

    await engine.reset();

    expect(engine.state<DemoState>('demo')?.widgets).toEqual([]);
    expect(engine.journal()).toEqual([]);
  });

  it('serves the journal and reset over the control URL', async () => {
    await createWidget('over-http');

    const journal = (await (
      await fetch(`${engine.controlUrl}/journal?twin=demo`)
    ).json()) as {
      entries: Array<{ path: string }>;
    };
    const reset = await fetch(`${engine.controlUrl}/reset`, { method: 'POST' });
    const after = (await (
      await fetch(`${engine.controlUrl}/journal`)
    ).json()) as {
      entries: unknown[];
    };

    expect(journal.entries.map((entry) => entry.path)).toEqual(['/v1/widgets']);
    expect(reset.status).toBe(200);
    expect(after.entries).toEqual([]);
  });

  it('refuses two twins that claim the same host', async () => {
    await expect(
      startTwins({ twins: [demoTwin, { ...demoTwin, name: 'second' }] }),
    ).rejects.toThrow('Host "api.demo.example.com" is served by both');
  });

  it('routes a separate process that uses only the printed environment', async () => {
    const script = [
      "const r = await fetch('https://api.demo.example.com/v1/widgets', {",
      "  method: 'POST', headers: { 'content-type': 'application/json' },",
      "  body: JSON.stringify({ name: 'from-child' }) });",
      "const u = await fetch('https://api.unknown.example.com/x');",
      'console.log(JSON.stringify([r.status, u.status]));',
    ].join('\n');
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(
        process.execPath,
        ['--input-type=module', '-e', script],
        { env: { PATH: process.env.PATH, ...engine.env } },
      );
      let stdout = '';
      child.stdout.on('data', (chunk: Buffer) => {
        stdout += chunk.toString();
      });
      child.once('error', reject);
      child.once('close', (code) =>
        code === 0 ? resolve(stdout) : reject(new Error(`exit ${code}`)),
      );
    });

    expect(JSON.parse(output.trim())).toEqual([201, 599]);
    expect(engine.journal().map((entry) => entry.host)).toEqual([
      'api.demo.example.com',
      'api.unknown.example.com',
    ]);
  });
});

describe('twins engine host precedence', () => {
  const named = (name: string, host: string) =>
    defineTwin({
      hosts: [host],
      name,
      routes({ app }) {
        app.get('/who', (c) =>
          c.json({
            forwarded: c.req.header('x-forwarded-host') ?? null,
            twin: name,
          }),
        );
      },
      state: () => ({}),
    });

  it('sends repeated requests to the exact host, and a subdomain to the wildcard with its own host', async () => {
    const precedence = await startTwins({
      twins: [
        named('wildcard', '*.pre.example.com'),
        named('exact', 'api.pre.example.com'),
      ],
    });
    try {
      const results: unknown[] = [];
      for (const host of [
        'api.pre.example.com',
        'api.pre.example.com',
        'api.pre.example.com',
        'eu.pre.example.com',
      ]) {
        const response = await proxiedRequest(
          precedence,
          `https://${host}/who`,
        );
        results.push(JSON.parse(response.body));
      }

      expect(results).toEqual([
        { forwarded: 'api.pre.example.com', twin: 'exact' },
        { forwarded: 'api.pre.example.com', twin: 'exact' },
        { forwarded: 'api.pre.example.com', twin: 'exact' },
        { forwarded: 'eu.pre.example.com', twin: 'wildcard' },
      ]);
    } finally {
      await precedence.close();
    }
  });
});
