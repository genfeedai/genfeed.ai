import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { McpUpstreamError } from '@mcp/tools/mcp-tool-error';
import type { HttpService } from '@nestjs/axios';
import type { AxiosInstance } from 'axios';
import { describe, expect, it, vi } from 'vitest';
import { BaseApiClient } from './base-api-client';
import {
  BRAND_SETTINGS_REFUSED_MESSAGE,
  CHANNEL_SETTINGS_REFUSED_MESSAGE,
  CONTENT_AGENT_REFUSED_MESSAGE,
  ORGANIZATION_SETTINGS_REFUSED_MESSAGE,
  OwnerSettingsClient,
  withoutSecretSettings,
} from './owner-settings.client';

const storedAttributes = {
  isMcpApprovalRequired: true,
  isWatermarkEnabled: true,
  isWebhookEnabled: true,
  webhookEndpoint: 'https://hooks.example.test/in',
  webhookSecret: 'whsec_private',
  webhookDeliveryStatus: { status: 'ok' },
  isByokEnabled: true,
  timezone: 'Europe/Paris',
};

function createClient(
  overrides: { patch?: () => Promise<unknown>; status?: number } = {},
) {
  const requests: Array<{ body?: unknown; method: string; url: string }> = [];
  const http = {
    interceptors: { request: { use: () => 0 } },
    get: async (url: string) => {
      requests.push({ method: 'get', url });
      return url === '/auth/whoami'
        ? { data: { data: { organization: { id: 'org-1' } } } }
        : { data: { data: { attributes: storedAttributes, id: 's-1' } } };
    },
    delete: vi.fn(async (url: string) => {
      requests.push({ method: 'delete', url });
      if (overrides.status) {
        throw Object.assign(new Error('refused'), {
          response: { data: {}, status: overrides.status },
        });
      }
      return { data: {} };
    }),
    patch: vi.fn(async (url: string, body: unknown) => {
      requests.push({ body, method: 'patch', url });
      if (overrides.status) {
        throw Object.assign(new Error('refused'), {
          response: {
            data: {
              errors: [{ detail: 'Plan limits are managed by billing' }],
            },
            status: overrides.status,
          },
        });
      }
      return { data: { data: { attributes: storedAttributes, id: 's-1' } } };
    }),
  } as unknown as AxiosInstance;
  const logger = createMockLogger();
  const base = new BaseApiClient(
    logger,
    { axiosRef: { create: () => http } } as unknown as HttpService,
    asConfigService({ get: () => undefined }),
  );
  return { client: new OwnerSettingsClient(base), requests };
}

describe('OwnerSettingsClient', () => {
  it('reads the settings of the organization the call acts in, without secrets', async () => {
    const { client, requests } = createClient();

    const { organizationId, settings } =
      await client.readOrganizationSettings();

    expect(organizationId).toBe('org-1');
    expect(requests.map(({ url }) => url)).toEqual([
      '/auth/whoami',
      '/organizations/org-1/settings',
    ]);
    expect(settings).toEqual({
      isMcpApprovalRequired: true,
      isWatermarkEnabled: true,
      timezone: 'Europe/Paris',
    });
    expect(JSON.stringify(settings)).not.toContain('whsec_private');
  });

  it('patches the settings and returns what is stored, without secrets', async () => {
    const { client, requests } = createClient();

    const { settings } = await client.updateOrganizationSettings({
      isWatermarkEnabled: false,
    });

    expect(requests.at(-1)).toEqual({
      body: { isWatermarkEnabled: false },
      method: 'patch',
      url: '/organizations/org-1/settings',
    });
    expect(settings).not.toHaveProperty('webhookSecret');
    expect(settings).not.toHaveProperty('webhookEndpoint');
    expect(settings).not.toHaveProperty('isByokEnabled');
  });

  it.each([401, 403])(
    'names the missing scope and role when the API answers %s',
    async (status) => {
      const { client } = createClient({ status });

      const failure = await client
        .updateOrganizationSettings({ isWatermarkEnabled: false })
        .catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(McpUpstreamError);
      expect((failure as McpUpstreamError).message).toBe(
        ORGANIZATION_SETTINGS_REFUSED_MESSAGE,
      );
      expect(ORGANIZATION_SETTINGS_REFUSED_MESSAGE).toContain(
        'organization-settings:write',
      );
    },
  );

  it('keeps the API message for a field the API refuses', async () => {
    const { client } = createClient({ status: 400 });

    const failure = await client
      .updateOrganizationSettings({ seatsLimit: 99 })
      .catch((error: unknown) => error);

    expect((failure as McpUpstreamError).message).toBe(
      'Plan limits are managed by billing',
    );
  });
});

describe('OwnerSettingsClient brand settings', () => {
  it('patches the brand settings route for the named brand', async () => {
    const { client, requests } = createClient();

    await client.updateBrandSettings('brand-1', { slug: 'acme-co' });

    expect(requests.at(-1)).toEqual({
      body: { slug: 'acme-co' },
      method: 'patch',
      url: '/brands/brand-1/settings',
    });
  });

  it('deletes through the brand settings route', async () => {
    const { client, requests } = createClient();

    await client.deleteBrand('brand-1');

    expect(requests.at(-1)).toEqual({
      method: 'delete',
      url: '/brands/brand-1/settings',
    });
  });

  it.each([401, 403])(
    'names the missing scope, role and brand when the API answers %s',
    async (status) => {
      const { client } = createClient({ status });

      for (const failure of await Promise.all([
        client.updateBrandSettings('brand-1', { slug: 'x' }).catch((e) => e),
        client.deleteBrand('brand-1').catch((e) => e),
      ])) {
        expect((failure as McpUpstreamError).message).toBe(
          BRAND_SETTINGS_REFUSED_MESSAGE,
        );
      }
      expect(BRAND_SETTINGS_REFUSED_MESSAGE).toContain('brand-settings:write');
    },
  );
});

function createChannelClient(status?: number) {
  const requests: Array<{ body?: unknown; method: string; url: string }> = [];
  const refuse = () => {
    if (status) {
      throw Object.assign(new Error('refused'), {
        response: { data: {}, status },
      });
    }
  };
  const http = {
    interceptors: { request: { use: () => 0 } },
    get: async (url: string) => {
      requests.push({ method: 'get', url });
      refuse();
      return url.endsWith('/posting-times')
        ? { data: { times: [{ hour: 9, minute: 0 }] } }
        : {
            data: {
              data: {
                channel: {
                  handle: 'acme',
                  id: 'cred-1',
                  platform: 'instagram',
                },
                scheduledPosts: [],
                scheduledPostsTotal: 0,
              },
            },
          };
    },
    delete: async (url: string) => {
      requests.push({ method: 'delete', url });
      refuse();
      return { data: {} };
    },
    put: async (url: string, body: unknown) => {
      requests.push({ body, method: 'put', url });
      refuse();
      return { data: { times: (body as { times: unknown[] }).times } };
    },
  } as unknown as AxiosInstance;
  const logger = createMockLogger();
  const base = new BaseApiClient(
    logger,
    { axiosRef: { create: () => http } } as unknown as HttpService,
    asConfigService({ get: () => undefined }),
  );
  return { client: new OwnerSettingsClient(base), requests };
}

describe('OwnerSettingsClient channel settings', () => {
  it('previews a disconnect through the channel settings route', async () => {
    const { client, requests } = createChannelClient();

    const preview = await client.previewChannelDisconnect('cred-1');

    expect(requests).toEqual([
      { method: 'get', url: '/credentials/cred-1/settings/disconnect-preview' },
    ]);
    expect(preview.channel.handle).toBe('acme');
  });

  it('disconnects through the channel settings route', async () => {
    const { client, requests } = createChannelClient();

    await client.disconnectChannel('cred-1');

    expect(requests).toEqual([
      { method: 'delete', url: '/credentials/cred-1/settings' },
    ]);
  });

  it('reads and replaces posting times on the existing posting-times route', async () => {
    const { client, requests } = createChannelClient();

    expect(await client.readPostingTimes('cred-1')).toEqual([
      { hour: 9, minute: 0 },
    ]);
    expect(
      await client.replacePostingTimes('cred-1', [{ hour: 18, minute: 30 }]),
    ).toEqual([{ hour: 18, minute: 30 }]);
    expect(requests.at(-1)).toEqual({
      body: { times: [{ hour: 18, minute: 30 }] },
      method: 'put',
      url: '/credentials/cred-1/posting-times',
    });
  });

  it.each([401, 403])(
    'names the missing scope, role and brand when the API answers %s',
    async (status) => {
      const { client } = createChannelClient(status);

      for (const failure of await Promise.all([
        client.previewChannelDisconnect('cred-1').catch((e) => e),
        client.disconnectChannel('cred-1').catch((e) => e),
      ])) {
        expect((failure as McpUpstreamError).message).toBe(
          CHANNEL_SETTINGS_REFUSED_MESSAGE,
        );
      }
      expect(CHANNEL_SETTINGS_REFUSED_MESSAGE).toContain(
        'brand-settings:write',
      );
    },
  );
});

describe('withoutSecretSettings', () => {
  it('drops every key, secret and webhook field', () => {
    expect(Object.keys(withoutSecretSettings(storedAttributes))).toEqual([
      'isMcpApprovalRequired',
      'isWatermarkEnabled',
      'timezone',
    ]);
  });
});

describe('OwnerSettingsClient content agents', () => {
  function createAgentClient(status?: number) {
    const requests: Array<{ body?: unknown; method: string; url: string }> = [];
    const answer =
      (method: string, data: unknown) =>
      async (url: string, body?: unknown) => {
        requests.push({ body, method, url });
        if (status) {
          throw Object.assign(new Error('refused'), {
            response: { data: {}, status },
          });
        }
        return { data: { data } };
      };
    const http = {
      interceptors: { request: { use: () => 0 } },
      get: answer('get', [{ id: 'a1' }]),
      patch: answer('patch', { id: 'a1', videosPerDay: 5 }),
      post: answer('post', { id: 'a1', isActive: false }),
    } as unknown as AxiosInstance;
    const base = new BaseApiClient(
      createMockLogger(),
      { axiosRef: { create: () => http } } as unknown as HttpService,
      asConfigService({ get: () => undefined }),
    );
    return { client: new OwnerSettingsClient(base), requests };
  }

  it('reads, changes and pauses agents under their brand', async () => {
    const { client, requests } = createAgentClient();

    expect(await client.listContentAgents('b1')).toEqual([{ id: 'a1' }]);
    expect(
      await client.updateDailyVideoPlan('b1', 'a1', { videosPerDay: 5 }),
    ).toMatchObject({ videosPerDay: 5 });
    expect(await client.pauseContentAgent('b1', 'a1')).toMatchObject({
      isActive: false,
    });
    expect(requests).toEqual([
      { method: 'get', url: '/brands/b1/content-agents' },
      {
        body: { videosPerDay: 5 },
        method: 'patch',
        url: '/brands/b1/content-agents/a1/daily-video-plan',
      },
      { method: 'post', url: '/brands/b1/content-agents/a1/pause' },
    ]);
  });

  it.each([401, 403])(
    'says what the connection lacks when the API answers %s',
    async (status) => {
      await expect(
        createAgentClient(status).client.listContentAgents('b1'),
      ).rejects.toThrow(CONTENT_AGENT_REFUSED_MESSAGE);
    },
  );
});
