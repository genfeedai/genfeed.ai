import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  API_KEY_SCOPE_PRESETS,
  MCP_MODULE_SCOPES,
} from '@genfeedai/contracts/constants';
import { MCP_BRAND_ICON_FILES } from '@mcp/mcp/brand-icons';
import {
  MCP_SERVER_CARD_PATHS,
  OPENAI_APPS_CHALLENGE_PATH,
  registerWellKnownRoutes,
} from '@mcp/mcp/well-known-routes';
import express from 'express';

/**
 * Exercises the real Express route table `main.ts` mounts, without booting
 * Nest (no Redis or API here). Node's global `fetch` stands in for a browser
 * client fetching discovery documents cross-origin.
 */
async function listen(): Promise<{ baseUrl: string; server: Server }> {
  const app = express();
  registerWellKnownRoutes(app);
  const server = await new Promise<Server>((resolve) => {
    const started = app.listen(0, '127.0.0.1', () => resolve(started));
  });
  const { port } = server.address() as AddressInfo;
  return { baseUrl: `http://127.0.0.1:${port}`, server };
}

function close(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

describe('registerWellKnownRoutes', () => {
  let server: Server;
  let baseUrl: string;

  beforeEach(() => {
    vi.stubEnv('GENFEEDAI_API_PUBLIC_URL', 'https://api.genfeed.ai');
    vi.stubEnv('GENFEEDAI_MCP_PUBLIC_URL', '');
    vi.stubEnv('GENFEEDAI_MICROSERVICES_MCP_URL', '');
    vi.stubEnv('GENFEEDAI_PUBLIC_URL', '');
    vi.stubEnv('GENFEED_DOCS_URL', '');
  });

  afterEach(async () => {
    if (server) await close(server);
    vi.unstubAllEnvs();
  });

  it('serves byte-identical protected-resource metadata at the bare and path-suffixed locations, cross-origin (#4553 defects 2 and 4)', async () => {
    vi.stubEnv('GENFEEDAI_MCP_PUBLIC_URL', 'https://mcp.genfeed.ai');
    ({ baseUrl, server } = await listen());

    const [bare, suffixed] = await Promise.all([
      fetch(`${baseUrl}/.well-known/oauth-protected-resource`),
      fetch(`${baseUrl}/.well-known/oauth-protected-resource/mcp`),
    ]);

    expect(bare.status).toBe(200);
    expect(suffixed.status).toBe(200);
    for (const response of [bare, suffixed]) {
      expect(response.headers.get('access-control-allow-origin')).toBe('*');
      expect(response.headers.get('cache-control')).toBe('public, max-age=300');
      expect(response.headers.get('content-type')).toContain(
        'application/json',
      );
    }

    const [bareBody, suffixedBody] = await Promise.all([
      bare.text(),
      suffixed.text(),
    ]);
    expect(suffixedBody).toBe(bareBody);
    expect(JSON.parse(bareBody)).toEqual({
      authorization_servers: ['https://api.genfeed.ai'],
      bearer_methods_supported: ['header'],
      resource: 'https://mcp.genfeed.ai/mcp',
      resource_documentation: 'https://docs.genfeed.ai/api-reference/mcp',
      resource_name: 'Genfeed',
      resource_policy_uri: 'https://genfeed.ai/privacy',
      resource_tos_uri: 'https://genfeed.ai/terms',
      scopes_supported: [
        ...API_KEY_SCOPE_PRESETS.mcp,
        'brand-kit:write',
        'organization-settings:write',
        'brand-settings:write',
        'ads:read',
        'posts:read',
        'credentials:read',
        ...MCP_MODULE_SCOPES,
      ],
    });
  });

  it("points a self-hosted resource at the operator's own policies", async () => {
    vi.stubEnv('GENFEEDAI_MCP_PUBLIC_URL', 'https://mcp.example.test/mcp');
    vi.stubEnv('GENFEEDAI_PUBLIC_URL', 'https://content.example.test');
    vi.stubEnv('GENFEED_DOCS_URL', 'https://docs.example.test');
    ({ baseUrl, server } = await listen());

    const response = await fetch(
      `${baseUrl}/.well-known/oauth-protected-resource/mcp`,
    );

    await expect(response.json()).resolves.toMatchObject({
      resource_documentation: 'https://docs.example.test/api-reference/mcp',
      resource_policy_uri: 'https://content.example.test/privacy',
      resource_tos_uri: 'https://content.example.test/terms',
    });
  });

  it('suffixes the well-known path with the full resource path, not just /mcp', async () => {
    vi.stubEnv('GENFEEDAI_MCP_PUBLIC_URL', 'https://self-hosted.test/genfeed/');
    ({ baseUrl, server } = await listen());

    const suffixed = await fetch(
      `${baseUrl}/.well-known/oauth-protected-resource/genfeed/mcp`,
    );
    const wrongSuffix = await fetch(
      `${baseUrl}/.well-known/oauth-protected-resource/mcp`,
    );

    expect(suffixed.status).toBe(200);
    expect(wrongSuffix.status).toBe(404);
    await expect(suffixed.json()).resolves.toMatchObject({
      resource: 'https://self-hosted.test/genfeed/mcp',
    });
  });

  it.each(Object.keys(MCP_BRAND_ICON_FILES))(
    'serves the %s brand icon same-origin with its declared type',
    async (path) => {
      ({ baseUrl, server } = await listen());

      const response = await fetch(`${baseUrl}${path}`);
      const body = Buffer.from(await response.arrayBuffer());
      const icon = MCP_BRAND_ICON_FILES[path];

      expect(response.status).toBe(200);
      expect(response.headers.get('access-control-allow-origin')).toBe('*');
      expect(response.headers.get('x-content-type-options')).toBe('nosniff');
      expect(response.headers.get('content-type')).toContain(icon?.mimeType);
      if (icon?.mimeType === 'image/png') {
        // Clients sniff magic bytes and reject a type mismatch.
        expect(body.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
      } else {
        expect(body.toString('utf8')).toMatch(/^<svg [^>]*viewBox=/);
        expect(body.toString('utf8')).not.toMatch(/<script|on\w+=/i);
      }
    },
  );

  it.each(MCP_SERVER_CARD_PATHS)(
    'keeps the server card at %s cross-origin',
    async (path) => {
      ({ baseUrl, server } = await listen());

      const response = await fetch(`${baseUrl}${path}`);

      expect(response.status).toBe(200);
      expect(response.headers.get('access-control-allow-origin')).toBe('*');
      await expect(response.json()).resolves.toMatchObject({
        name: 'genfeed-mcp-server',
        transport: { endpoint: 'https://mcp.genfeed.ai/mcp' },
      });
    },
  );
  it('serves the canonical product font cross-origin without authentication', async () => {
    ({ baseUrl, server } = await listen());
    const response = await fetch(
      `${baseUrl}/assets/fonts/dm-sans-variable.woff2?v=qa`,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('font/woff2');
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(
      Buffer.from(await response.arrayBuffer())
        .subarray(0, 4)
        .toString(),
    ).toBe('wOF2');
  });

  it('serves the admin endpoint its own protected-resource metadata', async () => {
    vi.stubEnv('GENFEEDAI_MCP_PUBLIC_URL', 'https://mcp.genfeed.ai');
    ({ baseUrl, server } = await listen());

    const response = await fetch(
      `${baseUrl}/.well-known/oauth-protected-resource/mcp/admin`,
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      resource: 'https://mcp.genfeed.ai/mcp/admin',
    });
  });

  it('serves the ChatGPT endpoint its own protected-resource metadata', async () => {
    vi.stubEnv('GENFEEDAI_MCP_PUBLIC_URL', 'https://mcp.genfeed.ai');
    ({ baseUrl, server } = await listen());

    const [chatgpt, standard] = await Promise.all(
      ['/mcp/chatgpt', '/mcp'].map(async (path) =>
        (
          await fetch(`${baseUrl}/.well-known/oauth-protected-resource${path}`)
        ).json(),
      ),
    );

    expect(chatgpt).toEqual({
      ...standard,
      resource: 'https://mcp.genfeed.ai/mcp/chatgpt',
    });
  });

  it('serves the OpenAI domain challenge from the environment as exactly the token in plain text, unauthenticated', async () => {
    vi.stubEnv('OPENAI_APPS_CHALLENGE_TOKEN', 'challenge-token-from-ssm');
    ({ baseUrl, server } = await listen());

    const response = await fetch(`${baseUrl}${OPENAI_APPS_CHALLENGE_PATH}`);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/plain');
    expect(await response.text()).toBe('challenge-token-from-ssm');
  });

  it('answers 404 for the OpenAI domain challenge while no token is configured', async () => {
    vi.stubEnv('OPENAI_APPS_CHALLENGE_TOKEN', '');
    ({ baseUrl, server } = await listen());

    const response = await fetch(`${baseUrl}${OPENAI_APPS_CHALLENGE_PATH}`);

    expect(response.status).toBe(404);
  });
});
