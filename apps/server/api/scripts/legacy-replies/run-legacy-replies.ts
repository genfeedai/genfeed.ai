import type { PrismaClient } from '@genfeedai/prisma';
import type { Client } from 'pg';
import { workspaceRef } from '../recheck-stopped-instagram-posts';
import { copyLegacyReplies, countUncopied } from './copy-legacy-replies';
import { HIDE_LIMITS, HIDE_SQL, UNDO_SQL } from './legacy-replies.sql';
import type {
  CopyReport,
  HideReport,
  LegacyRepliesArgs,
} from './legacy-replies.types';

const LOCK_KEY = 'legacy-replies';
const COMMANDS = ['copy', 'hide', 'undo'] as const;

export function parseLegacyRepliesArgs(
  argv: readonly string[],
): LegacyRepliesArgs {
  const [name, ...flags] = argv;
  const command = COMMANDS.find((candidate) => candidate === name);
  if (!command || flags.some((flag) => flag !== '--live'))
    throw new Error('Expected copy, hide or undo, and optionally --live');
  return { command, isLive: flags.includes('--live') };
}

/**
 * Runs one command, alone: a second run waits for no one and stops. Every command
 * is a dry run unless told otherwise, and prints counts only, with workspaces by
 * reference, because the logs of the workflow that runs it are public.
 */
export async function runLegacyReplies(
  prisma: PrismaClient,
  client: Client,
  { command, isLive }: LegacyRepliesArgs,
  log: (line: string) => void,
): Promise<void> {
  const lock = await client.query<{ acquired: boolean }>(
    'SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS acquired',
    [LOCK_KEY],
  );
  if (!lock.rows[0]?.acquired)
    throw new Error('Another legacy-replies command is running');
  const mode = isLive ? 'live' : 'dry-run';
  try {
    if (command === 'copy') {
      const report = await copyLegacyReplies(prisma, isLive);
      for (const line of formatCopyReport(report)) log(`${mode} ${line}`);
      if (report.failures.length > 0)
        throw new Error(
          `${report.failures.length} replies were not copied: ${JSON.stringify(report.failures.slice(0, 20))}`,
        );
      return;
    }
    if (command === 'hide') {
      const left = countUncopied(await copyLegacyReplies(prisma, false));
      if (left > 0)
        throw new Error(
          `${left} replies are not copied yet: nothing was hidden. Run copy first`,
        );
    }
    const report = await switchVisibility(client, command, isLive);
    for (const [table, count] of Object.entries(report))
      log(`${mode} count ${command} ${table} ${count}`);
  } finally {
    await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [
      LOCK_KEY,
    ]);
  }
}

export function formatCopyReport({ counts }: CopyReport): string[] {
  if (counts.length === 0) return ['count copy nothing left'];
  return counts.map(
    (entry) =>
      `count copy ${entry.table} workspace=${workspaceRef(entry.organizationId)} ${Object.entries(
        entry.counts,
      )
        .map(([outcome, count]) => `${outcome}=${count}`)
        .join(' ')}`,
  );
}

async function switchVisibility(
  client: Client,
  command: 'hide' | 'undo',
  isLive: boolean,
): Promise<HideReport> {
  const report: HideReport = { posts: 0, source_posts: 0 };
  await client.query('BEGIN');
  try {
    for (const limit of HIDE_LIMITS) await client.query(limit);
    for (const { sql, table } of command === 'hide' ? HIDE_SQL : UNDO_SQL)
      report[table] = (await client.query(sql)).rowCount ?? 0;
    await client.query(isLive ? 'COMMIT' : 'ROLLBACK');
    return report;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}
