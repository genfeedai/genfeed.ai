import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { API_KEY_POST_READ_SCOPES } from '@api/helpers/utils/auth/api-key-publishing-scope.util';
import { getToolByName, isReadOnlyToolName } from '@genfeedai/actions';
import { ApiKeyScope, hasExplicitApiKeyAdminScope } from '@genfeedai/contracts';
import { API_KEY_PERMISSION_GROUPS } from '@genfeedai/contracts/constants';
import { ForbiddenException } from '@nestjs/common';

/** What a route does to tenant data, as far as the API-key baseline cares. */
export type ApiKeyRouteAccess = 'read' | 'write';

const READ_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Registry resources whose scopes belong to one dedicated route family. Each
 * of those routes names its scope with `@RequiredScopes`, so the scope must
 * never satisfy the baseline of an undecorated route: a key limited to
 * `models3d:read` would otherwise read every route that names no scope (#9200).
 */
const ROUTE_DEDICATED_RESOURCE_IDS: ReadonlySet<string> = new Set(['models3d']);

const registryResources = API_KEY_PERMISSION_GROUPS.flatMap(
  (group) => group.resources,
).filter((resource) => !ROUTE_DEDICATED_RESOURCE_IDS.has(resource.id));

/** Every resource write scope in the permission registry. */
const WRITE_CAPABLE_SCOPES: ReadonlySet<string> = new Set(
  registryResources.flatMap((resource) => resource.writeScopes),
);

/**
 * Every resource scope in the registry. A write level always includes the
 * resource's read scopes, so a write scope is also read-capable.
 */
const READ_CAPABLE_SCOPES: ReadonlySet<string> = new Set([
  ...registryResources.flatMap((resource) => resource.readScopes),
  ...WRITE_CAPABLE_SCOPES,
]);

/** GET/HEAD/OPTIONS read; every other method (and an unknown one) writes. */
export function resolveApiKeyMethodAccess(
  method: string | undefined,
): ApiKeyRouteAccess {
  return method && READ_METHODS.has(method.toUpperCase()) ? 'read' : 'write';
}

/**
 * The baseline for routes marked `@ApiKeyReadAccess()` and for agent tools
 * that name no scope of their own.
 *
 * - `admin` keys pass (they are minted server-side only).
 * - Read access needs any resource scope from the permission registry
 *   (`*:read` or a resource write scope).
 * - Write access needs a resource write scope (`*:create|update|delete`,
 *   `posts:*`, `brands:write`).
 *
 * Narrow privileged scopes (`credits:provision`, `managed-inference:execute`)
 * and route-dedicated scopes (`models3d:*`) satisfy only the routes that name
 * them.
 */
export function hasApiKeyBaselineAccess(
  scopes: readonly string[] | undefined,
  access: ApiKeyRouteAccess,
): boolean {
  if (!Array.isArray(scopes)) {
    return false;
  }
  if (hasExplicitApiKeyAdminScope(scopes)) {
    return true;
  }
  const capable =
    access === 'read' ? READ_CAPABLE_SCOPES : WRITE_CAPABLE_SCOPES;
  return scopes.some((scope) => capable.has(scope));
}

const ADMIN_ONLY: readonly string[] = [ApiKeyScope.ADMIN];

/**
 * Tools whose data has its own permission (#9129, #9200): the MCP connector
 * reaches them through `/agent-tools`, so they need the same scopes as the
 * matching REST routes (`/posts`, `/messages`, `/newsletters`,
 * `/outreach-campaigns`, `/bots`).
 */
const AGENT_TOOL_SCOPES: Readonly<Record<string, readonly string[]>> = {
  complete_outreach_sequence: ADMIN_ONLY,
  create_livestream_bot: ADMIN_ONLY,
  create_outreach_sequence: ADMIN_ONLY,
  get_newsletter_results: API_KEY_POST_READ_SCOPES,
  get_newsletter_subscribers: API_KEY_POST_READ_SCOPES,
  get_outreach_sequence_analytics: ADMIN_ONLY,
  get_posts: API_KEY_POST_READ_SCOPES,
  get_social_conversation: API_KEY_POST_READ_SCOPES,
  get_social_conversations: API_KEY_POST_READ_SCOPES,
  manage_livestream_bot: ADMIN_ONLY,
  pause_outreach_sequence: ADMIN_ONLY,
  start_outreach_sequence: ADMIN_ONLY,
};

/**
 * Translating a video needs the scope of `POST /videos/:videoId/translate` on
 * every path that runs the tool. The controller checks it for direct calls and
 * the tool executor for agent turns.
 */
export function assertApiKeyVideoTranslationScope(
  user: Partial<Pick<AuthenticatedUser, 'isApiKey' | 'scopes'>>,
  toolName: string,
  parameters: Readonly<Record<string, unknown>>,
): void {
  if (
    user.isApiKey !== true ||
    toolName !== 'transform_media' ||
    parameters.operation !== 'translate' ||
    hasExplicitApiKeyAdminScope(user.scopes ?? []) ||
    user.scopes?.includes(ApiKeyScope.VIDEOS_CREATE)
  ) {
    return;
  }
  throw new ForbiddenException({
    code: 'API_KEY_SCOPE_REQUIRED',
    detail: `Translating a video requires ${ApiKeyScope.VIDEOS_CREATE}.`,
    title: 'Insufficient API key scope',
  });
}

/**
 * `POST /agent-tools/:name/execute` dispatches read and write tools alike, so
 * the route takes the read baseline and each tool is held to the baseline its
 * own effect needs: a tool not known to be read-only needs a write scope.
 */
export function assertApiKeyAgentToolBaselineAccess(
  user: Pick<AuthenticatedUser, 'isApiKey' | 'scopes'>,
  toolName: string,
  parameters: Readonly<Record<string, unknown>>,
): void {
  if (user.isApiKey !== true) {
    return;
  }
  assertApiKeyVideoTranslationScope(user, toolName, parameters);
  const toolScopes =
    getToolByName(toolName)?.toolset === 'brand-kit'
      ? [ApiKeyScope.BRAND_KIT_WRITE, ApiKeyScope.BRANDS_WRITE]
      : AGENT_TOOL_SCOPES[toolName];
  if (toolScopes) {
    if (toolScopes.some((scope) => user.scopes?.includes(scope))) {
      return;
    }
    throw new ForbiddenException({
      code: 'API_KEY_SCOPE_REQUIRED',
      detail: `The ${toolName} tool requires ${toolScopes[0]}.`,
      title: 'Insufficient API key scope',
    });
  }
  const access: ApiKeyRouteAccess = isReadOnlyToolName(toolName)
    ? 'read'
    : 'write';
  if (hasApiKeyBaselineAccess(user.scopes, access)) {
    return;
  }
  throw new ForbiddenException({
    code: 'API_KEY_SCOPE_REQUIRED',
    detail: `The ${toolName} tool requires an API key with ${access} access.`,
    title: 'Insufficient API key scope',
  });
}
