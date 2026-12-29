/**
 * Fold imported items into SQL-grouped averages: each bucket's average is
 * re-weighted by post count so one imported reel cannot outvote fifty
 * Genfeed posts, and buckets only imports have are added. Sorted by average
 * engagement descending, as the SQL queries are.
 */
export function mergeWeightedAverages<
  G extends { avgEngagementRate: number; totalPosts: number },
  I extends { engagementRate: number },
  R,
>(
  genfeed: G[],
  imported: I[],
  readGenfeedKey: (row: G) => string,
  readImportedKey: (item: I) => string,
  build: (key: string, avgEngagementRate: number, totalPosts: number) => R,
): R[] {
  if (imported.length === 0) {
    return genfeed.map((row) =>
      build(readGenfeedKey(row), row.avgEngagementRate, row.totalPosts),
    );
  }
  const buckets = new Map<string, { sum: number; count: number }>();
  for (const row of genfeed) {
    buckets.set(readGenfeedKey(row), {
      count: row.totalPosts,
      sum: row.avgEngagementRate * row.totalPosts,
    });
  }
  for (const item of imported) {
    const key = readImportedKey(item);
    const bucket = buckets.get(key) ?? { count: 0, sum: 0 };
    bucket.count += 1;
    bucket.sum += item.engagementRate;
    buckets.set(key, bucket);
  }
  return [...buckets.entries()]
    .map(([key, bucket]) =>
      build(
        key,
        bucket.count > 0 ? bucket.sum / bucket.count : 0,
        bucket.count,
      ),
    )
    .sort((a, b) => {
      const left = (a as { avgEngagementRate: number }).avgEngagementRate;
      const right = (b as { avgEngagementRate: number }).avgEngagementRate;
      return right - left;
    });
}
