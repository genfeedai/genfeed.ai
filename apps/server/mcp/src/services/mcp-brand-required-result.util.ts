import type { McpBrandOption } from '@genfeedai/actions';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { getPublicAppUrl } from '@mcp/mcp/setup-page';
import { mcpToolErrorResult } from '@mcp/tools/mcp-tool-error';

/** Brand names only: the ids a client retries with stay in structuredContent. */
function listBrandLabels(brands: readonly McpBrandOption[]): string {
  return brands
    .map((brand) => (brand.label === brand.id ? 'Unnamed brand' : brand.label))
    .join(', ');
}

/**
 * Rejection for a generation that names no brand (#5786). `undefined` means
 * the caller's brands could not be loaded.
 */
export function brandRequiredToolResult(brands: McpBrandOption[] | undefined) {
  if (!brands) {
    return mcpToolErrorResult({
      brands: [],
      code: 'brand_required',
      message:
        'Choose a brand for this generation. Your brands could not be loaded right now, so try again in a moment.',
    });
  }
  if (brands.length === 0) {
    return mcpToolErrorResult({
      brands,
      code: 'brand_required',
      message:
        'You have no brand to generate for yet. Create a brand in Genfeed (Settings > Brands), or ask an organization admin to create one and give you access, then retry.',
      nextStepUrl: `${getPublicAppUrl()}${APP_ROUTES.SETTINGS.BRANDS}`,
    });
  }
  return mcpToolErrorResult({
    brands,
    code: 'brand_required',
    message: `Choose a brand for this generation. Available brands: ${listBrandLabels(brands)}.`,
  });
}

/** Rejection for a draft that names no brand when the organization has several (#10071). */
export function brandChoiceToolResult(brands: McpBrandOption[]) {
  return mcpToolErrorResult({
    brands,
    code: 'brand_required',
    message: `Choose a brand for this call. Available brands: ${listBrandLabels(brands)}.`,
  });
}
