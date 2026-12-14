import type {
  OrganizationOption,
  OrganizationOptionBrand,
} from '@genfeedai/contracts/interfaces';
import { mcpToolErrorResult } from '@mcp/tools/mcp-tool-error';

/** One readable line per organization: its name, then its brand names. */
export function describeOrganizationChoices(
  organizations: readonly OrganizationOption[],
  brandsByOrganization: ReadonlyMap<string, OrganizationOptionBrand[]>,
): string {
  return organizations
    .map((organization) => {
      const brands = brandsByOrganization.get(organization.id) ?? [];
      const brandNames = brands.length
        ? brands.map((brand) => brand.label).join(', ')
        : 'no brands yet';
      return `- ${organization.label}: ${brandNames}`;
    })
    .join('\n');
}

/**
 * Rejection for a call on a connection that covers several organizations and
 * names none. People read organization and brand names; the ids and slugs a
 * client retries with stay in structuredContent.
 */
export function organizationRequiredToolResult(
  organizations: readonly OrganizationOption[],
  brandsByOrganization: ReadonlyMap<string, OrganizationOptionBrand[]>,
) {
  return mcpToolErrorResult({
    code: 'organization_required',
    message: `Which organization and brand should this use?\n\n${describeOrganizationChoices(organizations, brandsByOrganization)}`,
    organizations: organizations.map(({ id, label, slug }) => ({
      brands: brandsByOrganization.get(id) ?? [],
      id,
      label,
      slug,
    })),
  });
}
