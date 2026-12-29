import type { ReviewedProviderRate } from '@genfeedai/contracts/interfaces';

/**
 * The model registry's approved provider rates, by `provider:endpoint`. Change
 * an entry to approve another rate. The models are switched off, the way a
 * model only the platform itself picks can be.
 */
export function createApprovedRates(
  rates: Record<string, Partial<ReviewedProviderRate>> = {},
) {
  const versionOf = (key: string) => `approved-${JSON.stringify(rates[key])}`;

  return {
    model: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        const key = `${where.provider}:${where.endpoint}`;
        if (!rates[key] || where.organizationId !== null || where.isDeleted)
          return null;
        return {
          cost: 0,
          costPerUnit: null,
          endpoint: where.endpoint,
          hasAudioToggle: false,
          hasResolutionOptions: false,
          id: key,
          isActive: false,
          isDeleted: false,
          isFree: false,
          key: `catalog-key-of/${where.endpoint}`,
          minCost: null,
          pendingProviderContractVersion: null,
          pricingType: null,
          provider: where.provider,
          providerCostUsd: null,
          providerInputSchema: null,
          reviewedProviderContractVersion: versionOf(key),
        };
      },
    },
    modelProviderContract: {
      findMany: async ({ where }: { where: { modelId: { in: string[] } } }) =>
        where.modelId.in.map((key) => {
          const [provider] = key.split(':', 1);
          return {
            conditionalDimensions: null,
            discoveredAt: new Date('2026-12-01T00:00:00Z'),
            endpoint: key.slice(`${provider}:`.length),
            lastSeenAt: new Date('2026-12-01T00:00:00Z'),
            mappingStatus: 'supported',
            modelId: key,
            pricing: {
              currency: 'USD',
              rates: [
                {
                  component: 'output',
                  unit: 'output',
                  when: {},
                  ...rates[key],
                },
              ],
              sourceUrl: 'https://provider.example/pricing',
              verifiedAt: '2026-12-01T00:00:00.000Z',
            },
            provider,
            reviewStatus: 'approved',
            version: versionOf(key),
          };
        }),
    },
  };
}
