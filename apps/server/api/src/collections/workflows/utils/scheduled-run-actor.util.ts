import type { RunSystemWorkflowInput } from '@api/collections/workflows/system-workflow-definition';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { MemberRole } from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';
import { readRecord, readString } from '@genfeedai/utils/data/extract.util';
import { traced } from '@libs/tracing/traced';

/**
 * Run metadata naming the recorded owner a stand-in runs for. A failure is
 * shown as that owner's, so a customer never reads the name of whoever set
 * their workspace up.
 */
const ACTING_FOR_OWNER_KEY = 'actingForOwnerUserId';

const activeMember = {
  isActive: true,
  isDeleted: false,
  user: { is: { isDeleted: false } },
} satisfies Prisma.MemberWhereInput;

const activeManager = {
  ...activeMember,
  role: {
    is: {
      isDeleted: false,
      key: { in: [MemberRole.OWNER, MemberRole.ADMIN] },
    },
  },
} satisfies Prisma.MemberWhereInput;

type MemberReader = Pick<PrismaService, 'member'>;

export type ScheduledRunActor = {
  /** Spread into the run's metadata; empty when the owner runs it. */
  metadata: Record<string, unknown>;
  userId: string;
};

/** A scheduled run has nobody it may run as; it is skipped, not failed. */
export class ScheduledRunActorUnavailableError extends Error {
  constructor(organizationId: string) {
    super(`No active owner or admin can run this for ${organizationId}`);
    this.name = 'ScheduledRunActorUnavailableError';
  }
}

/**
 * Who a scheduled measuring job runs as, per organization (#14652): its
 * recorded owner while they are an active member, otherwise its longest-standing
 * active owner, otherwise its longest-standing active admin. An organization
 * with none of them is absent, and its job must not be queued.
 *
 * Only for work that cannot spend credits, publish or message somebody.
 */
export const resolveScheduledRunActors = traced(
  'resolveScheduledRunActors',
  async (
    prisma: MemberReader,
    organizations: ReadonlyArray<{ id: string; userId: string }>,
  ): Promise<Map<string, ScheduledRunActor>> => {
    const actors = new Map<string, ScheduledRunActor>();
    if (organizations.length === 0) return actors;

    const activeOwners = await prisma.member.findMany({
      distinct: ['organizationId'],
      select: { organizationId: true, userId: true },
      take: organizations.length,
      where: {
        ...activeMember,
        organizationId: { in: organizations.map(({ id }) => id) },
        OR: organizations.map(({ id, userId }) => ({
          organizationId: id,
          userId,
        })),
      },
    });
    for (const { organizationId, userId } of activeOwners) {
      actors.set(organizationId, { metadata: {}, userId });
    }

    const ownerOf = new Map(
      organizations
        .filter(({ id }) => !actors.has(id))
        .map(({ id, userId }) => [id, userId]),
    );
    if (ownerOf.size === 0) return actors;

    // `owner` sorts after `admin`, so descending puts owners first; `distinct`
    // keeps the first row of each organization.
    const managers = await prisma.member.findMany({
      distinct: ['organizationId'],
      orderBy: [{ role: { key: 'desc' } }, { createdAt: 'asc' }, { id: 'asc' }],
      select: { organizationId: true, userId: true },
      take: ownerOf.size,
      where: { ...activeManager, organizationId: { in: [...ownerOf.keys()] } },
    });
    for (const { organizationId, userId } of managers) {
      actors.set(organizationId, {
        metadata: { [ACTING_FOR_OWNER_KEY]: ownerOf.get(organizationId) },
        userId,
      });
    }
    return actors;
  },
);

/** Who a system workflow run is recorded and runs as, and its metadata. */
export const resolveRunActor = traced(
  'resolveRunActor',
  async (
    prisma: MemberReader,
    input: Pick<
      RunSystemWorkflowInput,
      'canStandInForOwner' | 'metadata' | 'organizationId' | 'userId'
    >,
    userId: string,
  ): Promise<ScheduledRunActor> => {
    const { organizationId: id } = input;
    if (input.userId || !input.canStandInForOwner) {
      return { metadata: { ...input.metadata }, userId };
    }
    const actor = (
      await resolveScheduledRunActors(prisma, [{ id, userId }])
    ).get(id);
    if (!actor) throw new ScheduledRunActorUnavailableError(id);
    return { ...actor, metadata: { ...input.metadata, ...actor.metadata } };
  },
);

/** The recorded owner of an organization, active or not. */
export const findOrganizationOwner = traced(
  'findOrganizationOwner',
  async (
    prisma: Pick<PrismaService, 'organization'>,
    organizationId: string,
  ): Promise<string> => {
    const organization = await prisma.organization.findUnique({
      select: { userId: true },
      where: { id: organizationId },
    });
    if (!organization?.userId) {
      throw new Error(
        `Cannot resolve workflow owner for organization ${organizationId}`,
      );
    }
    return organization.userId;
  },
);

/** The recorded owner behind a stand-in's run, from its stored `result`. */
export function readActingForOwner(result: unknown): string | undefined {
  return readString(
    readRecord(readRecord(result).metadata)[ACTING_FOR_OWNER_KEY],
  );
}

/** Marks a child run of a stand-in the same way as its parent. */
export function inheritedActingForOwner(
  parentResult: unknown,
): Record<string, unknown> {
  const ownerUserId = readActingForOwner(parentResult);
  return ownerUserId ? { [ACTING_FOR_OWNER_KEY]: ownerUserId } : {};
}

/** Whether a stand-in still has the role they were picked for. */
export const isActiveManager = traced(
  'isActiveManager',
  async (
    prisma: MemberReader,
    organizationId: string,
    userId: string,
  ): Promise<boolean> => {
    const member = await prisma.member.findFirst({
      select: { id: true },
      where: { ...activeManager, organizationId, userId },
    });
    return member !== null;
  },
);
