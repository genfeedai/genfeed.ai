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
