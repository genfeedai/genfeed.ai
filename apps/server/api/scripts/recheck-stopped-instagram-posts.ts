/**
 * Ask Instagram once more about the posts analytics was switched off for.
 *
 * Before removals were recorded (#12171), an Instagram answer such as "this
 * media does not exist" switched a post's analytics off for good, so it is
 * never collected again and cannot be found removed. This makes those posts due
 * again; the normal collection then decides. One that still fails for another
 * reason is asked less and less often, but never switched off.
 *
 * It runs as the `instagram-recheck` option of the "Seed hosted SaaS" workflow.
 * Dry-run is the default. Workflow inputs and run logs are public, so the
 * workspaces are named by `workspaceRef`, never by name, slug or id, and must
 * belong to the owner the workflow is configured with.
 */

import { createHash } from 'node:crypto';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  CredentialPlatform,
  TargetAnalyticsCollectionState,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';

const WORKSPACE_REF_LENGTH = 12;
const WORKSPACE_REF_PATTERN = /^[0-9a-f]{12}$/;

export interface RecheckArgs {
  isLive: boolean;
  ownerEmail: string;
  workspaceRefs: string[];
}

export type RecheckClient = Pick<
  Prisma.TransactionClient,
  'organization' | 'post' | 'user'
>;

const STOPPED_POST_SELECT = {
  analyticsCollectionError: true,
  brand: { select: { label: true } },
  externalShortcode: true,
  id: true,
  publishedAt: true,
  url: true,
} satisfies Prisma.PostSelect;

export type StoppedPost = Prisma.PostGetPayload<{
  select: typeof STOPPED_POST_SELECT;
}>;

export interface WorkspaceRecheck {
  posts: StoppedPost[];
  ref: string;
  updated: number;
}

/** A one-way reference to a workspace that is safe in public run inputs. */
export function workspaceRef(organizationId: string): string {
  return createHash('sha256')
    .update(organizationId)
    .digest('hex')
    .slice(0, WORKSPACE_REF_LENGTH);
}

export function parseRecheckArgs(argv: readonly string[]): RecheckArgs {
  const ownerPrefix = '--ownerEmail=';
  const workspacesPrefix = '--workspaces=';
  let isLive = false;
  let ownerEmail = '';
  let workspaceRefs: string[] = [];
  for (const arg of argv) {
    if (arg === '--live') {
      isLive = true;
    } else if (arg.startsWith(ownerPrefix)) {
      ownerEmail = arg.slice(ownerPrefix.length).trim();
    } else if (arg.startsWith(workspacesPrefix)) {
      workspaceRefs = [
        ...new Set(arg.slice(workspacesPrefix.length).split(',')),
      ];
    } else {
      throw new Error('Unknown argument');
    }
  }
  if (!ownerEmail) {
    throw new Error('--ownerEmail=<email> is required');
  }
  if (
    workspaceRefs.length === 0 ||
    !workspaceRefs.every((ref) => WORKSPACE_REF_PATTERN.test(ref))
  ) {
    throw new Error('--workspaces=<ref>,<ref> is required');
  }
  return { isLive, ownerEmail, workspaceRefs };
}

/** Refuses the whole run when one workspace is not the owner's. */
async function resolveWorkspaces(
  prisma: RecheckClient,
  { ownerEmail, workspaceRefs }: RecheckArgs,
): Promise<Array<{ id: string; ref: string }>> {
  const owner = await prisma.user.findFirst({
    select: { id: true },
    where: { email: ownerEmail, isDeleted: false },
  });
  if (!owner) {
    throw new Error('No active user has the configured owner email');
  }
  const owned = await prisma.organization.findMany({
    select: { id: true },
    where: { isDeleted: false, userId: owner.id },
  });
  const idByRef = new Map(owned.map(({ id }) => [workspaceRef(id), id]));
  return workspaceRefs.map((ref) => {
    const id = idByRef.get(ref);
    if (!id) {
      throw new Error(`Workspace ${ref} does not belong to the owner`);
    }
    return { id, ref };
  });
}

/**
 * Published posts the collector itself switched off. A post whose owner turned
 * analytics off has no such stored failure, so it stays off.
 */
function stoppedInstagramPostsWhere(
  organizationId: string,
): Prisma.PostWhereInput {
  return scopedWhere(organizationId, {
    AND: [
      {
        analyticsCollectionError: {
          equals: 'analytics.collection_failed',
          path: ['code'],
        },
      },
      { analyticsCollectionError: { equals: false, path: ['isRetryable'] } },
    ],
    analyticsCollectionState: TargetAnalyticsCollectionState.FAILED,
    credentialId: { not: null },
    externalId: { not: null },
    isAnalyticsEnabled: false,
    parentId: null,
    platform: CredentialPlatform.INSTAGRAM,
    targetExecutionState: TargetExecutionState.PUBLISHED,
  });
}

export async function recheckStoppedInstagramPosts(
  prisma: RecheckClient,
  args: RecheckArgs,
  now = new Date(),
): Promise<WorkspaceRecheck[]> {
  const workspaces = await resolveWorkspaces(prisma, args);
  const report: WorkspaceRecheck[] = [];
  for (const { id: organizationId, ref } of workspaces) {
    const where = stoppedInstagramPostsWhere(organizationId);
    const posts = await prisma.post.findMany({
      orderBy: { publishedAt: 'asc' },
      select: STOPPED_POST_SELECT,
      where,
    });
    // Only the listed posts, and only while they are still switched off.
    const { count: updated } = args.isLive
      ? await prisma.post.updateMany({
          data: { analyticsNextCollectAt: now, isAnalyticsEnabled: true },
          where: { ...where, id: { in: posts.map((post) => post.id) } },
        })
      : { count: 0 };
    report.push({ posts, ref, updated });
  }
  return report;
}

/**
 * `instagram-recheck post` lines name posts and stay in the private task log.
 * The workflow prints only the `instagram-recheck count` lines.
 */
export function formatRecheckReport(
  report: readonly WorkspaceRecheck[],
  isLive: boolean,
): string[] {
  const mode = isLive ? 'live' : 'dry-run';
  return report.flatMap(({ posts, ref, updated }) => [
    ...posts.map(
      (post) =>
        `instagram-recheck post ${JSON.stringify({ workspace: ref, ...post })}`,
    ),
    `instagram-recheck count workspace=${ref} mode=${mode} matched=${posts.length} updated=${updated}`,
  ]);
}
