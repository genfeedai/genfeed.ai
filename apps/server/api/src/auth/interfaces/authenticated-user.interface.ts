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
   * Set only for an API key limited to some brands (#9130): the live brands
   * it may reach. Written by the key guard from the key row, never a header.
   */
  allowedBrandIds?: string[];
  /**
   * Set next to `allowedBrandIds` when those are a member's brands, not a
   * key's: the organization whose shared characters they may use as well.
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
