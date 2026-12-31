import type { BrandAccessActor } from '@api/authorization/brand-access/brand-access.service';
import type {
  AgentThreadAccessLevel,
  AgentThreadKind,
} from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';

/** What a request needs from a thread. */
export type AgentThreadAccessNeed = 'view' | 'collaborate' | 'manage';

/** The columns the access check reads from a thread. */
export interface AgentThreadAccessRow {
  brandId: string | null;
  id: string;
  kind: AgentThreadKind | string;
  organizationId: string;
  /** The host that opened it, such as `web` or `mcp`. */
  source: string | null;
  status: string | null;
  userId: string;
}

/** A thread the actor may use, and how. */
export interface AgentThreadAccess {
  /** Owner, or the strongest live share that still applies to the actor. */
  accessLevel: AgentThreadAccessLevel;
  /** The owner or an organization admin: may change sharing. */
  canManageShares: boolean;
  /**
   * The brands whose messages the actor may read in this thread; messages that
   * carry no brand are always readable. `undefined` means every brand: the
   * owner, or a viewer who reaches every brand of the organization. A message
   * keeps the brand it was written under when the thread later changes brand,
   * so history is checked per message, not against the thread's current brand.
   */
  historyBrandIds?: string[];
  thread: AgentThreadAccessRow;
}

/**
 * What the thread list needs to add shared threads for one viewer. `brandIds`
 * is `undefined` when the viewer reaches every brand of the organization.
 */
export interface AgentThreadListAccessScope extends BrandAccessActor {
  brandIds: string[] | undefined;
  /** The viewer's live role is owner or admin. */
  isAdmin: boolean;
}

/** What a thread list needs: the owner filter, and how the viewer reaches threads. */
export interface AgentThreadListAccess {
  ownerWhere: Prisma.AgentThreadWhereInput;
  scope: AgentThreadListAccessScope | null;
  userId: string;
}
