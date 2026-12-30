import type {
  McpCard,
  McpCardFact,
  McpCardMetric,
  McpCardView,
} from '@mcp/shared/interfaces/mcp-app.interface';
import {
  fact,
  formatAmount,
  metric,
  record,
  safeCardUrl,
  summaryCard,
  text,
  words,
} from '@mcp/ui/card-fields';

/**
 * `get_account`: who is connected and what is left to spend, as people name
 * things. Identifiers stay in the structured data for the agent.
 */
export function buildAccountView(data: Record<string, unknown>): McpCardView {
  const profile = record(data.profile);
  const credits = record(data.credits);
  const usage = record(data.usage);
  const cards: McpCard[] = [];
  if (Object.keys(profile).length) {
    const brandCount =
      typeof profile.brandCount === 'number' ? profile.brandCount : undefined;
    const brandChips = (Array.isArray(profile.brands) ? profile.brands : [])
      .map((brand) => ({
        avatarUrl: brandLogoUrl(record(brand)),
        label: text(record(brand), 'name'),
      }))
      .filter((chip) => chip.label);
    const brandNames = brandChips.map((chip) => chip.label);
    const brandsFact: McpCardFact[] =
      brandCount === 0 && text(profile, 'brandAccessMessage')
        ? fact('Brands', text(profile, 'brandAccessMessage'))
        : brandCount === 0
          ? fact('Brands', 'None yet. Create one in Genfeed to generate.')
          : brandCount !== undefined
            ? [
                {
                  ...(brandNames.length
                    ? {
                        items: brandChips.map(({ avatarUrl, label }) => ({
                          avatarUrl,
                          hasAvatar: true,
                          label,
                        })),
                      }
                    : {}),
                  label: 'Brands',
                  value: brandNames.join(', ') || String(brandCount),
                },
              ]
            : [];
    cards.push(
      summaryCard(
        text(profile, 'organizationName') || 'Genfeed account',
        [
          // The active brand is shown as the same brand tile as the list below.
          ...(text(profile, 'brandName')
            ? [
                {
                  items: [
                    {
                      avatarUrl: brandChips.find(
                        (chip) => chip.label === text(profile, 'brandName'),
                      )?.avatarUrl,
                      hasAvatar: true,
                      label: text(profile, 'brandName'),
                    },
                  ],
                  label: 'Active brand',
                  value: text(profile, 'brandName'),
                },
              ]
            : []),
          ...brandsFact,
          ...(typeof profile.isOnboardingCompleted === 'boolean'
            ? [
                {
                  label: 'Account setup',
                  status: profile.isOnboardingCompleted
                    ? 'completed'
                    : 'needs_attention',
                  value: profile.isOnboardingCompleted
                    ? 'Complete'
                    : 'Incomplete',
                },
              ]
            : []),
        ],
        {
          avatarUrl: safeCardUrl(text(profile, 'organizationLogoUrl')),
          hasAvatar: true,
          id: text(profile, 'organizationId'),
          status: words(text(profile, 'role')),
        },
      ),
    );
  }
  const balance = credits.balance ?? usage.currentBalance;
  const trend =
    typeof usage.trendPercentage === 'number' &&
    Number.isFinite(usage.trendPercentage)
      ? {
          direction:
            usage.trendPercentage > 0
              ? ('up' as const)
              : usage.trendPercentage < 0
                ? ('down' as const)
                : ('flat' as const),
          label: `${formatAmount(Math.abs(usage.trendPercentage))}%`,
        }
      : undefined;
  const metrics: McpCardMetric[] = [
    ...metric('Available', balance),
    ...metric('Used in 7 days', usage.usage7Days, { trend }),
    ...metric('Used in 30 days', usage.usage30Days),
  ].map((item, index) => ({ ...item, isPrimary: index === 0 }));
  if (metrics.length) {
    cards.push(summaryCard('Credits', [], { metrics }));
  }
  return {
    cards,
    isCountHidden: true,
    layout: 'cards',
    title: 'Genfeed account',
    total: cards.length,
  };
}

/** The brand's logo URL, when the API signed one for this caller. */
export function brandLogoUrl(row: Record<string, unknown>): string | undefined {
  return safeCardUrl(text(record(row.logo), 'cdnUrl'));
}

/** One brand: logo, handle, ACTIVE badge, description and a Select button. */
function brandCard(row: Record<string, unknown>): McpCard {
  const id = text(row, 'id');
  return summaryCard(
    text(row, 'label', 'name') || 'Brand',
    [...fact('Handle', text(row, 'slug'))],
    {
      ...(id
        ? { actions: [{ brandId: id, kind: 'select_brand', label: 'Select' }] }
        : {}),
      avatarUrl: brandLogoUrl(row),
      description: text(row, 'description', 'text').slice(0, 400),
      hasAvatar: true,
      id,
      status: row.isActive === true ? 'Active' : '',
    },
  );
}

/**
 * `get_brands`: one card per brand, with its logo, its own description and a
 * Select button that tells the host which brand the conversation works with.
 */
export function buildBrandsView(data: Record<string, unknown>): McpCardView {
  const rows = Array.isArray(data.brands)
    ? data.brands
    : data.brand
      ? [data.brand]
      : [];
  const cards = rows.slice(0, 24).map((value) => brandCard(record(value)));
  const accessMessage = text(data, 'brandAccessMessage');
  if (rows.length === 0 && accessMessage) {
    cards.push(
      summaryCard('No brand access', [], { description: accessMessage }),
    );
  }
  return {
    cards,
    layout: 'cards',
    title: 'Brands',
    total: rows.length,
  };
}

/**
 * `get_orgs`: the organization dropdown plus the brands of the
 * organization the connection works inside. Identifiers stay in the
 * structured data; the card shows names.
 */
export function buildOrganizationsView(
  data: Record<string, unknown>,
): McpCardView {
  const activeId = text(data, 'activeOrganizationId');
  const choices = (Array.isArray(data.organizations) ? data.organizations : [])
    .slice(0, 50)
    .map((value) => {
      const row = record(value);
      const id = text(row, 'id');
      return {
        id,
        isActive: id === activeId || (!activeId && row.isActive === true),
        label: text(row, 'label', 'name') || 'Organization',
      };
    })
    .filter((choice) => choice.id);
  const brands = (Array.isArray(data.brands) ? data.brands : [])
    .slice(0, 24)
    .map((value) => brandCard(record(value)));
  return {
    cards: brands,
    layout: 'organizations',
    organizations: {
      activeId: choices.find((choice) => choice.isActive)?.id ?? '',
      canSwitch: data.canSwitchOrganizations === true && choices.length > 1,
      choices,
    },
    title: 'Workspace',
    total: brands.length,
  };
}
