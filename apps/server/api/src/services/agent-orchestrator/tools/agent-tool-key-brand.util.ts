import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { brandOrUnbrandedClauses } from '@api/helpers/utils/auth/api-key-brand-restriction.util';
import type { ToolBrandAccessContext } from '@api/services/agent-orchestrator/tools/agent-tool-brand-scope.util';
import { apiKeyContextFromPrincipal } from '@api/services/agent-orchestrator/utils/agent-initiating-principal.util';
import type { CanonicalToolDefinition } from '@genfeedai/actions';

/** Parameters through which a tool call names a brand. */
const BRAND_PARAMETERS = [
  'brandId',
  'brandIds',
  'sourceBrandId',
  'targetBrandId',
] as const;

/** Lists the brands a caller picks from, so it runs before any is picked. */
const BRAND_LIST_TOOL = 'get_brands';

/**
 * Whether a brand-limited key's call leaves its brand open: it names none, and
 * the tool does not refuse that itself by requiring `brandId`.
 */
export function leavesKeyBrandOpen(
  tool: Pick<CanonicalToolDefinition, 'name' | 'parameters'>,
  contextBrandId: string | undefined,
  parameters: Record<string, unknown>,
): boolean {
  return (
    !contextBrandId &&
    tool.name !== BRAND_LIST_TOOL &&
    !tool.parameters.required?.includes('brandId') &&
    BRAND_PARAMETERS.every((name) => !parameters[name]?.toString())
  );
}

/** The brand such a call acts in: the key's only brand, else its default. */
export function keyDefaultBrandId(
  user: Pick<AuthenticatedUser, 'allowedBrandIds' | 'defaultBrandId'>,
): string | undefined {
  return user.allowedBrandIds?.length === 1
    ? user.allowedBrandIds[0]
    : user.defaultBrandId;
}

type ActingBrandContext = Pick<
  ToolBrandAccessContext,
  'apiKeyContext' | 'brandId' | 'initiatingPrincipal'
>;

/**
 * The brands a brand-limited key's tool call reads: the one the call acts in,
 * or else all of the key's. Undefined for every other caller.
 */
export function actingKeyBrandIds(
  context: ActingBrandContext,
): readonly string[] | undefined {
  const allowedBrandIds = (
    context.apiKeyContext ??
    apiKeyContextFromPrincipal(context.initiatingPrincipal)
  )?.allowedBrandIds;

  return allowedBrandIds && context.brandId
    ? [context.brandId]
    : allowedBrandIds;
}

/**
 * Prisma `where` part for a tool that reads rows without taking a brand: rows
 * of {@link actingKeyBrandIds} and of no brand. Empty for every other caller.
 */
export function actingBrandWhere(context: ActingBrandContext): {
  AND?: ReturnType<typeof brandOrUnbrandedClauses>;
} {
  const allowedBrandIds = actingKeyBrandIds(context);

  return allowedBrandIds
    ? { AND: brandOrUnbrandedClauses({ allowedBrandIds }) }
    : {};
}
