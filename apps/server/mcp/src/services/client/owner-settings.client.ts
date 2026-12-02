import { McpUpstreamError } from '@mcp/tools/mcp-tool-error';
import type { BaseApiClient } from './base-api-client';
import type { ApiError } from './client.types';

/**
 * Settings that carry a secret or point at an external endpoint. A tool result
 * lands in a model transcript, so these are never sent and never returned.
 * The API serializer includes some of them (`webhookSecret`), so reads are
 * filtered here as well.
 */
export const ORGANIZATION_SECRET_SETTINGS: ReadonlySet<string> = new Set([
  'byokOpenrouterApiKey',
  'isByokEnabled',
  'isWebhookEnabled',
  'webhookDeliveryStatus',
  'webhookEndpoint',
  'webhookEventTypes',
  'webhookSecret',
]);

export type OrganizationSettingsValues = Record<string, unknown>;

/** The stored settings without anything in {@link ORGANIZATION_SECRET_SETTINGS}. */
export function withoutSecretSettings(
  attributes: Record<string, unknown>,
): OrganizationSettingsValues {
  return Object.fromEntries(
    Object.entries(attributes).filter(
      ([key]) => !ORGANIZATION_SECRET_SETTINGS.has(key),
    ),
  );
}

export const ORGANIZATION_SETTINGS_REFUSED_MESSAGE =
  'This connection cannot change organization settings. Changing them needs the organization-settings:write scope and an owner or admin role in the organization. Reconnect the Genfeed connector without limiting its scopes to read-only, use the standard /mcp endpoint, or change the setting in the Genfeed web app (Settings).';

interface WhoamiOrganization {
  id?: string;
}

export class OwnerSettingsClient {
  constructor(private readonly base: BaseApiClient) {}

  /** The organization this call acts in, as the API resolved it. */
  private activeOrganizationId(): Promise<string> {
    return this.base.request(
      'reading the organization',
      async (http) => {
        const response = await http.get('/auth/whoami');
        const organization: WhoamiOrganization | undefined =
          response.data?.data?.organization;
        if (!organization?.id) throw new Error('No active organization');
        return organization.id;
      },
      this.base.failWith('Failed to read the organization'),
    );
  }

  async readOrganizationSettings(): Promise<{
    organizationId: string;
    settings: OrganizationSettingsValues;
  }> {
    const organizationId = await this.activeOrganizationId();
    return this.base.request(
      'reading organization settings',
      async (http) => {
        const response = await http.get(
          `/organizations/${encodeURIComponent(organizationId)}/settings`,
        );
        return {
          organizationId,
          settings: withoutSecretSettings(this.base.unwrapAttributes(response)),
        };
      },
      this.base.failWithDetail('Failed to read the organization settings'),
    );
  }

  async updateOrganizationSettings(settings: OrganizationSettingsValues) {
    const organizationId = await this.activeOrganizationId();
    return this.base.request(
      'changing organization settings',
      async (http) => {
        const response = await http.patch(
          `/organizations/${encodeURIComponent(organizationId)}/settings`,
          settings,
        );
        return {
          organizationId,
          settings: withoutSecretSettings(this.base.unwrapAttributes(response)),
        };
      },
      this.refusal('Failed to change the organization settings'),
    );
  }

  private refusal(failure: string) {
    return (error: ApiError) => {
      const status = error.response?.status;
      if (status === 401 || status === 403) {
        throw new McpUpstreamError(ORGANIZATION_SETTINGS_REFUSED_MESSAGE, {
          status,
        });
      }
      return this.base.failWithDetail(failure)(error);
    };
  }
}
