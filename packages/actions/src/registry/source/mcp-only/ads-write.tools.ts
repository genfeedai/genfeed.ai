import { META_DRAFT_GOALS } from '@genfeedai/contracts/constants/meta-draft-ads.constant';
import { META_SPECIAL_AD_CATEGORIES } from '@genfeedai/contracts/constants/meta-special-ad-category.constant';
import type { SourceTool } from '../../../interfaces/source-tool.interface';

const accountFields = {
  adAccountId: {
    type: 'string',
    pattern: '^act_[0-9]+$',
    description: 'Connected Meta account ID including act_.',
  },
  credentialId: {
    type: 'string',
    minLength: 1,
    description: 'Facebook credential with ads_management.',
  },
};
const budget = {
  type: 'number',
  exclusiveMinimum: 0,
  maximum: 1_000_000_000,
  description:
    'Amount in account currency. Provide only one budget. Changing it may affect live spend.',
};
function editTool(
  name: string,
  entityId: string,
  description: string,
): SourceTool {
  return {
    name,
    description,
    creditCost: 0,
    requiredRole: 'user',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['adAccountId', 'credentialId', entityId],
      properties: {
        ...accountFields,
        [entityId]: { type: 'string', pattern: '^[0-9]+$' },
        name: { type: 'string', minLength: 1, maxLength: 255 },
        status: {
          type: 'string',
          enum: ['PAUSED'],
          description: 'Omit to preserve current delivery.',
        },
        ...(entityId === 'adId'
          ? {}
          : { dailyBudget: budget, lifetimeBudget: budget }),
        ...(entityId === 'adSetId'
          ? {
              endTime: {
                type: 'string',
                description: 'ISO 8601 end date or timestamp.',
              },
            }
          : {}),
      },
    },
  };
}

export const MCP_ADS_WRITE_TOOLS: SourceTool[] = [
  {
    name: 'create_ads_meta_draft',
    description:
      'Create a paused campaign, paused ad set and one paused ad per Library asset after approval. Draft settings use the account minimum daily budget and business country. Review budget and audience in Ads Manager before publishing. Ask the user whether the ads are for sales or for traffic, and pass their answer. Ask the user which special ad category applies, or to confirm that none does, and pass their answer. Never assume none. Retry partial results with the identical requestId and input. For review_required, check Ads Manager before doing anything else.',
    creditCost: 0,
    requiredRole: 'user',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: [
        'adAccountId',
        'credentialId',
        'requestId',
        'specialAdCategories',
        'goal',
        'assetIds',
        'name',
        'headline',
        'body',
        'linkUrl',
      ],
      properties: {
        ...accountFields,
        requestId: {
          type: 'string',
          description: 'A unique UUID per draft. Reuse it for retries.',
        },
        specialAdCategories: {
          type: 'array',
          minItems: 1,
          uniqueItems: true,
          items: { type: 'string', enum: [...META_SPECIAL_AD_CATEGORIES] },
          description:
            "What the user said the ads are about: jobs, financial products, housing, or social issues, elections and politics. Use ['NONE'] alone only when the user confirmed that none applies. Create gambling ads in Ads Manager instead.",
        },
        goal: {
          type: 'string',
          enum: [...META_DRAFT_GOALS],
          description:
            'SALES: Meta looks for people likely to buy, and pixelId is required. TRAFFIC: Meta looks for people likely to open the link.',
        },
        pixelId: {
          type: 'string',
          pattern: '^[0-9]+$',
          maxLength: 64,
          description:
            'Only with goal SALES: the Meta pixel that records purchases on the linked site. This ad account must be able to use it. Ask the user for it; Meta Events Manager shows its ID.',
        },
        assetIds: {
          type: 'array',
          minItems: 1,
          maxItems: 10,
          uniqueItems: true,
          items: { type: 'string' },
          description: 'Library image or video IDs from the connected brand.',
        },
        name: { type: 'string', minLength: 1, maxLength: 200 },
        headline: { type: 'string', minLength: 1, maxLength: 255 },
        body: { type: 'string', minLength: 1, maxLength: 5000 },
        linkUrl: { type: 'string', pattern: '^https://', maxLength: 2048 },
      },
    },
  },

  editTool(
    'update_ads_campaign',
    'campaignId',
    'Rename, pause or change one budget on a Meta campaign after approval.',
  ),
  editTool(
    'update_ads_adset',
    'adSetId',
    'Rename, pause or change the end date or one budget on a Meta ad set after approval.',
  ),
  editTool(
    'update_ads_ad',
    'adId',
    'Rename or pause a Meta ad after approval.',
  ),
];
