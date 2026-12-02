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

export const BRAND_SETTINGS_REFUSED_MESSAGE =
  'This connection cannot change brand settings here. Changing them needs the brand-settings:write scope, an owner or admin role in the brand organization, and a brand inside the connection. Reconnect the Genfeed connector without limiting its scopes to read-only, use the standard /mcp endpoint, or change the setting in the Genfeed web app (Brand Settings).';

/** What the person is asked to confirm before a brand is deleted. */
export interface BrandSummary {
  id: string;
  isActive?: boolean;
  label?: string;
  slug?: string;
}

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

  readBrand(brandId: string): Promise<BrandSummary> {
    return this.base.request(
      'reading the brand',
      async (http) => {
        const attributes = this.base.unwrapAttributes(
          await http.get(`/brands/${encodeURIComponent(brandId)}`),
        );
        return {
          id: brandId,
          isActive:
            typeof attributes.isActive === 'boolean'
              ? attributes.isActive
              : undefined,
          label:
            typeof attributes.label === 'string' ? attributes.label : undefined,
          slug:
            typeof attributes.slug === 'string' ? attributes.slug : undefined,
        };
      },
      this.base.failWithDetail('Failed to read the brand'),
    );
  }

  updateBrandSettings(
    brandId: string,
    settings: Record<string, unknown>,
  ): Promise<BrandSummary> {
    return this.base.request(
      'changing brand settings',
      async (http) => {
        const attributes = this.base.unwrapAttributes(
          await http.patch(
            `/brands/${encodeURIComponent(brandId)}/settings`,
            settings,
          ),
        );
        return {
          id: brandId,
          isActive:
            typeof attributes.isActive === 'boolean'
              ? attributes.isActive
              : undefined,
          label:
            typeof attributes.label === 'string' ? attributes.label : undefined,
          slug:
            typeof attributes.slug === 'string' ? attributes.slug : undefined,
        };
      },
      this.refusal(
        'Failed to change the brand settings',
        BRAND_SETTINGS_REFUSED_MESSAGE,
      ),
    );
  }

  deleteBrand(brandId: string): Promise<void> {
    return this.base.request(
      'deleting the brand',
      async (http) => {
        await http.delete(`/brands/${encodeURIComponent(brandId)}/settings`);
      },
      this.refusal(
        'Failed to delete the brand',
        BRAND_SETTINGS_REFUSED_MESSAGE,
      ),
    );
  }

  private refusal(
    failure: string,
    refusedMessage: string = ORGANIZATION_SETTINGS_REFUSED_MESSAGE,
  ) {
    return (error: ApiError) => {
      const status = error.response?.status;
      if (status === 401 || status === 403) {
        throw new McpUpstreamError(refusedMessage, { status });
      }
      return this.base.failWithDetail(failure)(error);
    };
  }
}
