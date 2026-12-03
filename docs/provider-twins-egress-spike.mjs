import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import dns from 'node:dns';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const requestPattern = /^\w+ https:\/\//;
const coreRequestPattern = /^GET https:\/\/probe\.invalid\//;
const certificateRejectionPattern = /TLS rejected|SELF_SIGNED_CERT_IN_CHAIN/;
const fixture = 'fixture';
const explicitAgentClients = new Set([
  'Stripe',
  'Telegram / grammY',
  'AWS S3',
  'AWS CloudWatch',
]);
const awsOptions = {
  credentials: { accessKeyId: fixture, secretAccessKey: fixture },
  maxAttempts: 1,
  region: 'us-west-1',
};

const probes = {
  async 'node:https'() {
    await new Promise((resolve, reject) => {
      https
        .get('https://probe.invalid/https', (response) => {
          response.resume();
          response.on('end', resolve);
          response.on('error', reject);
        })
        .on('error', reject);
    });
  },
  async fetch() {
    await fetch('https://openrouter.ai/api/v1/models', {
      signal: AbortSignal.timeout(3000),
    });
  },
  async axios() {
    const { default: axios } = await import('axios');
    await axios.get('https://graph.facebook.com/v25.0/me', { timeout: 3000 });
  },
  async 'Nest HttpService'() {
    const { HttpService } = await import('@nestjs/axios');
    const { firstValueFrom } = await import('rxjs');
    await firstValueFrom(
      new HttpService().get('https://graph.facebook.com/v25.0/me', {
        timeout: 3000,
      }),
    );
  },
  async Stripe(agent) {
    const { default: Stripe } = await import('stripe');
    await new Stripe(fixture, {
      httpAgent: agent,
      maxNetworkRetries: 0,
      timeout: 3000,
    }).prices.retrieve('price_fixture');
  },
  async Replicate() {
    const { default: Replicate } = await import('replicate');
    await new Replicate({ auth: fixture }).predictions.get(fixture);
  },
  async fal() {
    const { fal } = await import('@fal-ai/client');
    fal.config({ credentials: fixture });
    await fal.queue.status('fal-ai/flux/dev', { requestId: fixture });
  },
  async OpenAI() {
    const { default: OpenAI } = await import('openai');
    await new OpenAI({
      apiKey: fixture,
      maxRetries: 0,
      timeout: 3000,
    }).models.list();
  },
  async Anthropic() {
    const { default: Anthropic } = await import('@anthropic-ai/sdk');
    await new Anthropic({
      apiKey: fixture,
      maxRetries: 0,
      timeout: 3000,
    }).models.list();
  },
  async ElevenLabs() {
    const { ElevenLabsClient } = await import('@elevenlabs/elevenlabs-js');
    await new ElevenLabsClient({ apiKey: fixture }).voices.search(
      {},
      { maxRetries: 0, timeoutInSeconds: 3 },
    );
  },
  async 'X / Twitter'() {
    const { TwitterApi } = await import('twitter-api-v2');
    await new TwitterApi(fixture).v2.me();
  },
  async YouTube() {
    const { youtube } = await import('@googleapis/youtube');
    await youtube({ version: 'v3' }).channels.list(
      { id: [fixture], part: ['id'] },
      { retry: false },
    );
  },
  async 'Google OAuth'() {
    const { OAuth2Client } = await import('google-auth-library');
    await new OAuth2Client(fixture, fixture).getToken(fixture);
  },
  async 'LinkedIn OAuth'() {
    const { AuthClient } = await import('linkedin-api-client');
    const auth = new AuthClient({
      clientId: fixture,
      clientSecret: fixture,
      redirectUrl: 'https://app.example.test/callback',
    });
    await auth.exchangeAuthCodeForAccessToken(fixture);
  },
  async 'Bluesky OAuth fetch'() {
    const { safeFetchWrap } = await import('@atproto-labs/fetch-node');
    await using safeFetch = safeFetchWrap({
      allowImplicitRedirect: true,
      responseMaxSize: 64 * 1024,
      ssrfProtection: true,
      timeout: 3000,
    });
    await safeFetch('https://bsky.social/.well-known/oauth-protected-resource');
  },
  async 'Telegram / grammY'(agent) {
    const { Bot } = await import('grammy');
    await new Bot(fixture, {
      client: {
        baseFetchConfig: agent ? { agent } : undefined,
        timeoutSeconds: 3,
      },
    }).api.getMe();
  },
  async 'Discord REST'() {
    const { REST, Routes } = await import('discord.js');
    await new REST({ retries: 0, timeout: 3000 })
      .setToken(fixture)
      .get(Routes.user());
  },
  async 'Slack WebClient'() {
    const { WebClient } = await import('@slack/web-api');
    await new WebClient(fixture, {
      retryConfig: { retries: 0 },
      timeout: 3000,
    }).auth.test();
  },
  async 'Slack Bolt'() {
    const { App } = await import('@slack/bolt');
    const app = new App({
      appToken: fixture,
      clientOptions: { retryConfig: { retries: 0 }, timeout: 3000 },
      socketMode: true,
      token: fixture,
      tokenVerificationEnabled: false,
    });
    await app.client.auth.test();
  },
  async Resend() {
    const { Resend } = await import('resend');
    const result = await new Resend(fixture).emails.send({
      from: 'sender@example.test',
      subject: fixture,
      text: fixture,
      to: 'recipient@example.test',
    });
    if (result.error) {
      throw new Error(result.error.message);
    }
  },
  async 'PostHog MCP analytics'() {
    const { PostHog } = await import('@posthog/mcp');
    const client = new PostHog(fixture, {
      fetchRetryCount: 0,
      host: 'https://eu.i.posthog.com',
      requestTimeout: 3000,
    });
    client.capture({ distinctId: fixture, event: 'fixture_event' });
    await client.shutdown(3000);
  },
  async Sentry() {
    const { captureMessage, close, init } = await import('@sentry/nestjs');
    init({
      defaultIntegrations: false,
      dsn: 'https://fixture@sentry.example.test/1',
      tracesSampleRate: 0,
    });
    captureMessage('fixture');
    if (!(await close(3000))) {
      throw new Error('SDK flush timed out');
    }
  },
  async 'AWS S3'(agent) {
    const { HeadObjectCommand, S3Client } = await import('@aws-sdk/client-s3');
    const client = new S3Client({
      ...awsOptions,
      requestHandler: agent ? { httpsAgent: agent } : undefined,
    });
    try {
      await client.send(
        new HeadObjectCommand({ Bucket: 'twins-fixture', Key: 'fixture.png' }),
      );
    } finally {
      client.destroy();
    }
  },
  async 'AWS CloudWatch'(agent) {
    const { CloudWatchClient, PutMetricDataCommand } = await import(
      '@aws-sdk/client-cloudwatch'
    );
    const client = new CloudWatchClient({
      ...awsOptions,
      requestHandler: agent ? { httpsAgent: agent } : undefined,
    });
    try {
      await client.send(
        new PutMetricDataCommand({
          MetricData: [{ MetricName: fixture, Value: 1 }],
          Namespace: fixture,
        }),
      );
    } finally {
      client.destroy();
    }
  },
};

function restrictDns() {
  const lookup = dns.lookup.bind(dns);
  dns.lookup = (hostname, options, callback) => {
    if (
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === '::1'
    ) {
      return lookup(hostname, options, callback);
    }
    const done = typeof options === 'function' ? options : callback;
    const error = Object.assign(
      new Error('Direct provider DNS is blocked in this probe'),
      {
        code: 'ENOTFOUND',
      },
    );
    queueMicrotask(() => done(error));
  };
  syncBuiltinESMExports();
}

async function runClient(client) {
  restrictDns();
  try {
    const agent =
      process.argv[3] === '--explicit-agent' ? https.globalAgent : undefined;
    await probes[client](agent);
    console.info('SDK resolved');
  } catch (error) {
    // The proxy journal is authoritative. SDK error wrappers vary by client.
    if (
      error.code === 'ERR_MODULE_NOT_FOUND' ||
      (error instanceof TypeError && !error.cause)
    ) {
      throw error;
    }
    console.info(error.code ?? error.cause?.code ?? error.name);
  }
}

const responseBody = {
  data: [],
  id: fixture,
  items: [],
  object: 'list',
  ok: true,
  result: { first_name: fixture, id: 1, is_bot: true, username: fixture },
  voices: [],
};

async function runMatrix() {
  const { generateCACertificate, getLocal } = await import('mockttp');
  const ca = await generateCACertificate();
  const proxy = getLocal({ https: ca, passthroughUnknownProtocols: false });
  const dir = await mkdtemp(join(process.cwd(), '.twins-probe-'));
  const caPath = join(dir, 'ca.pem');
  let rejectedTls = 0;
  try {
    await writeFile(caPath, ca.cert);
    await proxy.start(0);
    const rule = await proxy
      .forAnyRequest()
      .always()
      .thenJson(200, responseBody);
    await proxy.on('tls-client-error', ({ failureCause }) => {
      if (failureCause === 'cert-rejected') {
        rejectedTls += 1;
      }
    });
    const proxyUrl = `http://127.0.0.1:${proxy.port}`;
    const proxyEnv = { HTTPS_PROXY: proxyUrl, HTTP_PROXY: proxyUrl };
    let seen = 0;

    async function run(client, env, flags = []) {
      const previousRejectedTls = rejectedTls;
      let note;
      try {
        const { stdout } = await promisify(execFile)(
          process.execPath,
          [fileURLToPath(import.meta.url), client, ...flags],
          { env, timeout: 7000 },
        );
        note = stdout.trim();
      } catch (error) {
        note = error.killed ? 'timeout' : `exit ${error.code}`;
      }
      const requests = await rule.getSeenRequests();
      const routes = requests
        .slice(seen)
        .map(({ method, url }) => `${method} ${url}`);
      seen = requests.length;
      return (
        routes.join(', ') ||
        (rejectedTls > previousRejectedTls ? 'TLS rejected' : note)
      );
    }

    console.info(`Node ${process.version}`);
    const withCa = {
      ...proxyEnv,
      NODE_EXTRA_CA_CERTS: caPath,
      NODE_USE_ENV_PROXY: '1',
    };
    const withoutCa = { ...proxyEnv, NODE_USE_ENV_PROXY: '1' };
    for (const client of Object.keys(probes)) {
      const result = await run(client, withCa);
      const noCa = await run(client, withoutCa);
      const noProxy = await run(client, {});
      console.info(`${client} | ${result} | ${noCa} | ${noProxy}`);
      if (explicitAgentClients.has(client)) {
        const viaAgent = await run(client, withCa, ['--explicit-agent']);
        console.info(`  Explicit agent | ${viaAgent}`);
        assert.match(
          viaAgent,
          requestPattern,
          'Explicit agent must route the request',
        );
      }
      assert.doesNotMatch(
        noProxy,
        requestPattern,
        'Control request reached the proxy',
      );
      if (client === 'Sentry') {
        const viaLowercase = await run(client, {
          ...withCa,
          https_proxy: proxyUrl,
        });
        console.info(`  Lowercase https_proxy | ${viaLowercase}`);
        assert.match(
          viaLowercase,
          requestPattern,
          'Sentry must route through lowercase https_proxy',
        );
      }
      if (client === 'node:https') {
        assert.match(result, coreRequestPattern);
        assert.match(noCa, certificateRejectionPattern);
      }
    }
  } finally {
    await proxy.stop();
    await rm(dir, { force: true, recursive: true });
  }
}

if (process.argv[2]) {
  await runClient(process.argv[2]);
} else {
  await runMatrix();
}
