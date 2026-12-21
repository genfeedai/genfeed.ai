import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { AgentWorkspaceToolHandler } from '@api/services/agent-orchestrator/tools/agent-workspace-tool-handler.service';
import { describe, expect, it, vi } from 'vitest';

/**
 * YouTube stays in the Genfeed app: an outside caller's `get_posts` list leaves
 * YouTube out and still returns the other platforms. The store evaluates the
 * platform filter the way the database does, where `platform` may be null.
 */

type Row = { id: string; platform: string | null } & Record<string, unknown>;

const ORG = 'org-1';
const ctx: ToolExecutionContext = { organizationId: ORG, userId: 'user-1' };
const posts: Row[] = [
  { id: 'yt', platform: 'youtube' },
  { id: 'tw', platform: 'twitter' },
  { id: 'none', platform: null },
].map((row) => ({ ...row, isDeleted: false, organizationId: ORG }));

type PlatformClause = { not: string } | undefined;

function matchesPlatform(row: Row, clause: Record<string, unknown>): boolean {
  const or = clause.OR as { platform: PlatformClause | null }[] | undefined;
  if (!or) return true;
  return or.some(({ platform }) => {
    if (platform === null) return row.platform === null;
    return platform !== undefined && row.platform !== null
      ? row.platform !== platform.not
      : false;
  });
}

function createHandler() {
  const postsService = {
    findAll: vi.fn(
      async (
        { where }: { where: { AND?: Record<string, unknown>[] } },
        { limit }: { limit: number },
      ) => ({
        docs: posts
          .filter((row) =>
            (where.AND ?? []).every((clause) => matchesPlatform(row, clause)),
          )
          .slice(0, limit),
      }),
    ),
  };
  const handler = new AgentWorkspaceToolHandler(
    {} as never,
    {} as never,
    {} as never,
    postsService as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  Object.assign(handler, {
    brandAccessService: {
      predicate: vi
        .fn()
        .mockResolvedValue({ isDeleted: false, organizationId: ORG }),
    },
  });
  return handler;
}

const listedIds = (result: { data?: Record<string, unknown> }): string[] =>
  ((result.data?.posts ?? []) as { id: string }[])
    .map((post) => post.id)
    .sort();

describe('get_posts keeps YouTube in the Genfeed app', () => {
  it.each(OUTSIDE_CALLERS)(
    'leaves YouTube out of the list for %s and keeps the rest',
    async (_name, origin) => {
      const result = await runWithActionOrigin(origin, () =>
        createHandler().listPosts({}, ctx),
      );

      expect(listedIds(result)).toEqual(['none', 'tw']);
    },
  );

  it.each(IN_APP_CALLERS)(
    'still lists YouTube for %s',
    async (_name, origin) => {
      const result = await runWithActionOrigin(origin, () =>
        createHandler().listPosts({}, ctx),
      );

      expect(listedIds(result)).toEqual(['none', 'tw', 'yt']);
    },
  );
});
