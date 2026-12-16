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
      'Create a paused traffic campaign, paused ad set and one paused ad per Library asset after approval. Draft settings use the account minimum daily budget and business country. Review budget and audience in Ads Manager before publishing. The draft declares no special ad category: for credit, employment, housing, or political and social issue ads, tell the user to set it in Ads Manager before publishing. Retry partial results with the identical requestId and input. For review_required, check Ads Manager before doing anything else.',
    creditCost: 0,
    requiredRole: 'user',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: [
        'adAccountId',
        'credentialId',
        'requestId',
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
