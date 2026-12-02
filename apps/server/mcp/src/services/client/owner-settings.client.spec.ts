import type { LoggerService } from '@libs/logger/logger.service';
import type { ConfigService } from '@mcp/config/config.service';
import { McpUpstreamError } from '@mcp/tools/mcp-tool-error';
import type { HttpService } from '@nestjs/axios';
import type { AxiosInstance } from 'axios';
import { describe, expect, it, vi } from 'vitest';
import { BaseApiClient } from './base-api-client';
import {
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
  const logger = {
    debug: () => 0,
    error: () => 0,
    warn: () => 0,
  } as unknown as LoggerService;
  const base = new BaseApiClient(
    logger,
    { axiosRef: { create: () => http } } as unknown as HttpService,
    { get: () => undefined } as unknown as ConfigService,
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

describe('withoutSecretSettings', () => {
  it('drops every key, secret and webhook field', () => {
    expect(Object.keys(withoutSecretSettings(storedAttributes))).toEqual([
      'isMcpApprovalRequired',
      'isWatermarkEnabled',
      'timezone',
    ]);
  });
});
