import type { IRequestContext } from '@api/common/interfaces/request-context.interface';
import type { ActionOrigin } from '@genfeedai/contracts';
import type { McpAccessMode } from '@genfeedai/mcp-kit';

interface IAuthenticatedEmailAddress {
  emailAddress?: string | null;
  id?: string | null;
  verification?: {
    status?: string | null;
  } | null;
}

export interface AuthenticatedUser {
  id: string;
  userId: string;
  organizationId: string;
  brandId: string;
  isSuperAdmin?: boolean;
  apiKeyId?: string;
  sessionId?: string;
  /**
   * Set for an API key limited to some brands (#9130) and, on
   * routes that follow the brand limit, for a member with some brands: the live
   * brands they may reach. Written by the guards, never from a header. A
   * request that signed in with a key also has `isApiKey`; an in-process agent
   * call for a limited key has this list without it.
   */
  allowedBrandIds?: string[];
  /**
   * Set next to `allowedBrandIds`: the organization whose characters and
   * Library elements, shared with those brands, may be used as well.
   */
  sharedCharactersIn?: string;
  /**
   * The default brand of a brand-limited API key, when it has one among
   * `allowedBrandIds`. Unlike `brandId` it is never a fallback pick.
   */
  defaultBrandId?: string;
  /**
   * An agent working in a workspace it opened itself that no person has
   * claimed yet. Written by the key guard from the key row, never a header.
   */
  isUnclaimedAgent?: boolean;
  /**
   * This request carries the person's own answer to the workflow review it
   * names. Written by the key guard after it verifies the MCP server's proof.
   */
  isVerifiedReviewAnswer?: boolean;
  /** The MCP session may move between its user's organizations. */
  canSwitchOrganizations?: boolean;
  mcpAccessMode?: McpAccessMode;
  actionOrigin?: ActionOrigin;
  scopes?: string[];
  stripeSubscriptionId?: string;
  stripeSubscriptionStatus?: string;
  subscriptionTier?: string;
  isApiKey?: boolean;
  emailAddresses?: IAuthenticatedEmailAddress[];
  firstName?: string | null;
  lastName?: string | null;
  primaryEmailAddressId?: string | null;
}

export interface AuthenticatedRequest {
  context?: IRequestContext;
  user?: AuthenticatedUser;
}
