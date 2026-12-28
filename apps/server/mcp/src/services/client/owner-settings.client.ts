import type { AgentVideoPreset } from '@genfeedai/contracts/constants';
import { McpUpstreamError } from '@mcp/tools/mcp-tool-error';
import type { BaseApiClient } from './base-api-client';
import type { ApiError } from './client.types';

/**
 * Settings that carry a secret or point at an external endpoint. A tool result
 * lands in a model transcript, so these are never sent and never returned.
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

export const CHANNEL_SETTINGS_REFUSED_MESSAGE =
  'This connection cannot disconnect a channel here. Disconnecting needs the brand-settings:write scope, an owner or admin role in the organization, and a channel of a brand inside the connection. Reconnect the Genfeed connector without limiting its scopes to read-only, use the standard /mcp endpoint, or disconnect the channel in the Genfeed web app (Brand Settings, Channels).';

export const CONTENT_AGENT_REFUSED_MESSAGE =
  'This connection cannot manage content agents here. Managing them needs the brand-settings:write scope, an owner or admin role in the organization, and a brand inside the connection. Reconnect the Genfeed connector without limiting its scopes to read-only, use the standard /mcp endpoint, or change the agent in the Genfeed web app (Automation, Agents).';

/** A change to what a content agent makes and spends per day. */
export interface DailyVideoPlan {
  dailyCreditBudget?: number;
  videoPreset?: AgentVideoPreset;
  videosPerDay?: number;
}

export interface ContentAgentSummary {
  /** True when the agent may publish without a review. */
  autoPublishEnabled: boolean;
  dailyCreditBudget: number;
  id: string;
  isActive: boolean;
  label: string | null;
  platforms: string[];
  /** The day's share of postsPerWeek, enforced by the server. */
  postsPerDay: number | null;
  /** Most posts a week, waiting drafts included. A target when publishingCeilingPerWeek is set. */
  postsPerWeek: number | null;
  publishingCeilingPerWeek: number | null;
  readyDraftReserve: number | null;
  runFrequency: string | null;
  videoPreset: AgentVideoPreset | null;
  videosPerDay: number;
  weeklyCreditBudget: number;
}

export interface ChannelPostingTime {
  hour: number;
  minute: number;
}

/** What disconnecting a channel changes, as the API reports it. No tokens. */
export interface ChannelDisconnectPreview {
  channel: {
    brandId?: string | null;
    handle?: string | null;
    id: string;
    platform?: string;
  };
  scheduledPosts: Array<{
    id: string;
    label?: string | null;
    scheduledDate?: string | null;
  }>;
  scheduledPostsTotal: number;
}

/** What the person is asked to confirm before a brand is deleted. */
export interface BrandSummary {
  id: string;
  isActive?: boolean;
  label?: string;
  slug?: string;
}

function postingTimesOf(body: unknown): ChannelPostingTime[] {
  const record = (body ?? {}) as {
    data?: { times?: ChannelPostingTime[] };
    times?: ChannelPostingTime[];
  };
  return record.times ?? record.data?.times ?? [];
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

  previewChannelDisconnect(
    credentialId: string,
  ): Promise<ChannelDisconnectPreview> {
    return this.base.request(
      'previewing the channel disconnect',
      async (http) => {
        const response = await http.get(
          `/credentials/${encodeURIComponent(credentialId)}/settings/disconnect-preview`,
        );
        return this.base.unwrapData<ChannelDisconnectPreview>(response);
      },
      this.refusal(
        'Failed to read the channel',
        CHANNEL_SETTINGS_REFUSED_MESSAGE,
      ),
    );
  }

  disconnectChannel(credentialId: string): Promise<void> {
    return this.base.request(
      'disconnecting the channel',
      async (http) => {
        await http.delete(
          `/credentials/${encodeURIComponent(credentialId)}/settings`,
        );
      },
      this.refusal(
        'Failed to disconnect the channel',
        CHANNEL_SETTINGS_REFUSED_MESSAGE,
      ),
    );
  }

  postSpacing(credentialId: string, minimumGapMinutes?: number | null) {
    const path = `/schedules/spacing/${encodeURIComponent(credentialId)}`;
    return this.base.request(
      'checking channel spacing',
      async (http) => {
        const response =
          minimumGapMinutes === undefined
            ? await http.get(path)
            : await http.put(path, { minimumGapMinutes });
        return this.base.unwrapObject<{
          minimumGapMinutes: number;
          usesDefault: boolean;
        }>(response);
      },
      this.base.failWithDetail('Failed to access channel spacing'),
    );
  }

  readPostingTimes(credentialId: string): Promise<ChannelPostingTime[]> {
    return this.base.request(
      'reading posting times',
      async (http) => {
        const response = await http.get(
          `/credentials/${encodeURIComponent(credentialId)}/posting-times`,
        );
        return postingTimesOf(response.data);
      },
      this.base.failWithDetail('Failed to read the posting times'),
    );
  }

  replacePostingTimes(
    credentialId: string,
    times: ChannelPostingTime[],
  ): Promise<ChannelPostingTime[]> {
    return this.base.request(
      'changing posting times',
      async (http) => {
        const response = await http.put(
          `/credentials/${encodeURIComponent(credentialId)}/posting-times`,
          { times },
        );
        return postingTimesOf(response.data);
      },
      this.base.failWithDetail('Failed to change the posting times'),
    );
  }

  listContentAgents(brandId: string): Promise<ContentAgentSummary[]> {
    return this.base.request(
      'reading the content agents',
      async (http) =>
        this.base.unwrapData<ContentAgentSummary[]>(
          await http.get(
            `/brands/${encodeURIComponent(brandId)}/content-agents`,
          ),
        ),
      this.refusal(
        'Failed to read the content agents',
        CONTENT_AGENT_REFUSED_MESSAGE,
      ),
    );
  }

  updateDailyVideoPlan(
    brandId: string,
    agentId: string,
    plan: DailyVideoPlan,
  ): Promise<ContentAgentSummary> {
    return this.base.request(
      'changing the daily video plan',
      async (http) =>
        this.base.unwrapData<ContentAgentSummary>(
          await http.patch(
            `/brands/${encodeURIComponent(brandId)}/content-agents/${encodeURIComponent(agentId)}/daily-video-plan`,
            plan,
          ),
        ),
      this.refusal(
        'Failed to change the daily video plan',
        CONTENT_AGENT_REFUSED_MESSAGE,
      ),
    );
  }

  pauseContentAgent(
    brandId: string,
    agentId: string,
  ): Promise<ContentAgentSummary> {
    return this.base.request(
      'pausing the content agent',
      async (http) =>
        this.base.unwrapData<ContentAgentSummary>(
          await http.post(
            `/brands/${encodeURIComponent(brandId)}/content-agents/${encodeURIComponent(agentId)}/pause`,
          ),
        ),
      this.refusal(
        'Failed to pause the content agent',
        CONTENT_AGENT_REFUSED_MESSAGE,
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
