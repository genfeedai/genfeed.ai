import {
  assertYoutubeAvailable,
  isYoutubeHiddenFrom,
} from '@api/action-origin/youtube-app-only.policy';
import { isContentRunRecord } from '@api/collections/content-runs/utils/content-run-data.util';
import { Prisma } from '@genfeedai/prisma';

/**
 * Where a run's `config` names the platform it draws from or is made for: the
 * source it remixes, the brief it started from, and where its result goes.
 */
const PLATFORM_PATHS = [
  ['sourceSnapshot', 'platform'],
  ['input', 'platform'],
  ['publish', 'platform'],
  ['draft', 'target', 'platform'],
];

function readPath(config: unknown, path: readonly string[]): unknown {
  return path.reduce<unknown>(
    (value, key) => (isContentRunRecord(value) ? value[key] : undefined),
    config,
  );
}

/** Refuses an outside caller a run whose source or target is YouTube. */
export function assertContentRunAvailable(config: unknown): void {
  const isYoutubeRun = PLATFORM_PATHS.some((path) => {
    const platform = readPath(config, path);
    return (
      typeof platform === 'string' && platform.toLowerCase().includes('youtube')
    );
  });
  if (isYoutubeRun) assertYoutubeAvailable();
}

/**
 * Narrows a run query to what the caller may see: the same rule as
 * `assertContentRunAvailable`, applied in the database so pages and counts stay
 * right. Runs without a platform stay in; the app's own query is unchanged.
 */
export function visibleContentRunWhere(
  where: Prisma.ContentRunWhereInput,
): Prisma.ContentRunWhereInput {
  if (!isYoutubeHiddenFrom()) return where;
  return {
    AND: [
      where,
      ...PLATFORM_PATHS.map(
        (path): Prisma.ContentRunWhereInput => ({
          OR: [
            { config: { equals: Prisma.AnyNull, path } },
            {
              NOT: {
                config: {
                  mode: 'insensitive',
                  path,
                  string_contains: 'youtube',
                },
              },
            },
          ],
        }),
      ),
    ],
  };
}
