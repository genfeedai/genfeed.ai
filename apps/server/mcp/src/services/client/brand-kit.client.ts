import { McpUpstreamError } from '@mcp/tools/mcp-tool-error';
import type { BaseApiClient } from './base-api-client';
import type { ApiError } from './client.types';

const BRAND_KIT_SECTION_PATH = {
  identity: 'identity',
  visual_identity: 'visual-identity',
  writing_voice: 'writing-voice',
  strategy: 'strategy',
} as const;

export type BrandKitSection = keyof typeof BRAND_KIT_SECTION_PATH;

/** What an owner reviews before the draft Brand Kit revision is approved. */
export interface BrandKitApprovalDraft {
  description?: string;
  name?: string;
  needsWebReview: boolean;
  revisionId: string;
  updatedAt: string;
  version: number;
}

/** The API answer to a brand rule call: what would be added, or what was saved. */
export interface BrandRulesResult {
  added: string[];
  alreadySaved?: string[];
  profileId?: string;
  saved: boolean;
}

interface ApprovalDraftResource {
  attributes?: {
    content?: {
      fields?: Record<string, { currentValue?: unknown } | undefined>;
      generationRules?: unknown;
    };
    updatedAt?: string;
    version?: number;
  };
  id?: string;
}

function textValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/**
 * The API refuses a Brand Kit write unless the connection holds the
 * `brand-kit:write` scope (or `brands:write`). A standard connection gets it
 * at sign-in, unless the client asked for read scopes only; the Claude
 * connector and the admin endpoint never do. Every write is also checked
 * against the target brand's organization and the user's role there.
 */
export const BRAND_KIT_EDIT_REFUSED_MESSAGE =
  "This connection cannot edit the Brand Kit here. Editing needs the brand-kit:write scope and an owner or admin role in the brand's organization. Reconnect the Genfeed connector without limiting its scopes to read-only, use the standard /mcp endpoint, or edit the Brand Kit in the Genfeed web app.";

export class BrandKitClient {
  constructor(private readonly base: BaseApiClient) {}

  updateSection(
    brandId: string,
    section: BrandKitSection,
    fields: Record<string, unknown>,
  ): Promise<void> {
    return this.base.request(
      'saving Brand Kit section',
      async (http) => {
        await http.patch(
          `/brands/${encodeURIComponent(brandId)}/brand-kit/${BRAND_KIT_SECTION_PATH[section]}`,
          fields,
        );
      },
      this.refusal('Failed to save the Brand Kit section'),
    );
  }

  /** The draft revision waiting for approval, as the owner will see it. */
  getApprovalDraft(brandId: string): Promise<BrandKitApprovalDraft> {
    return this.base.request(
      'reading the Brand Kit draft',
      async (http) => {
        const resource = this.base.unwrapData<ApprovalDraftResource>(
          await http.get(
            `/brands/${encodeURIComponent(brandId)}/brand-kit/approval`,
          ),
        );
        const content = resource.attributes?.content;
        return {
          description: textValue(content?.fields?.description?.currentValue),
          name: textValue(content?.fields?.label?.currentValue),
          needsWebReview: content?.generationRules !== undefined,
          revisionId: resource.id ?? '',
          updatedAt: resource.attributes?.updatedAt ?? '',
          version: resource.attributes?.version ?? 0,
        };
      },
      this.refusal('Failed to read the Brand Kit draft'),
    );
  }

  /** Approves the draft the owner reviewed; the API refuses a draft that changed since. */
  approveDraft(
    brandId: string,
    draft: Pick<BrandKitApprovalDraft, 'revisionId' | 'updatedAt'>,
  ): Promise<void> {
    return this.base.request(
      'approving the Brand Kit',
      async (http) => {
        await http.post(
          `/brands/${encodeURIComponent(brandId)}/brand-kit/approve`,
          draft,
        );
      },
      this.refusal('Failed to approve the Brand Kit'),
    );
  }

  /** What saving these rules would add, or (confirmed) saves them to the brand's active profile. */
  saveRules(
    brandId: string,
    rules: string[],
    confirmed: boolean,
  ): Promise<BrandRulesResult> {
    return this.base.request(
      confirmed ? 'saving brand rules' : 'previewing brand rules',
      async (http) => {
        const response = await http.post(
          `/brands/${encodeURIComponent(brandId)}/brand-kit/rules`,
          { confirmed, rules },
        );
        return this.base.unwrapData<BrandRulesResult>(response);
      },
      this.refusal('Failed to save the brand rules'),
    );
  }

  private refusal(failure: string) {
    return (error: ApiError) => {
      const status = error.response?.status;
      if (status === 401 || status === 403) {
        throw new McpUpstreamError(BRAND_KIT_EDIT_REFUSED_MESSAGE, { status });
      }
      return this.base.failWithDetail(failure)(error);
    };
  }
}
