import { McpApprovalPricingSerializer } from '@serializers/server/automation/mcp-approval-pricing.serializer';
import { expect, it } from 'vitest';

it('serializes the approved maximum without the private tariff', () => {
  const attributes = {
    estimatedCredits: 174,
    maximumCredits: 174,
    pricingSummary: 'Up to 174 credits. Unused credits are returned.',
    modelKey: 'video',
    quoteStatus: 'available',
  };
  const result = McpApprovalPricingSerializer.serialize({
    id: 'approval',
    ...attributes,
    snapshot: { privateRate: 1 },
  });
  expect(result).toMatchObject({ data: { attributes } });
  expect(JSON.stringify(result)).not.toContain('privateRate');
});
