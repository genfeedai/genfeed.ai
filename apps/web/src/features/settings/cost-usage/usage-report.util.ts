import type { ICostReportDailyTotals } from '@genfeedai/contracts/interfaces/billing';

const FORMULA_PREFIX_PATTERN = /^\s*[=+@-]/;

export function usageModelLabel(model: string | null): string {
  return model?.split('/').filter(Boolean).at(-1) || '—';
}

export function buildUsageRowsCsv(rows: (string | number)[][]): string {
  return rows
    .map((row) =>
      row
        .map((value) => {
          const text = String(value);
          const safe =
            typeof value === 'string' && FORMULA_PREFIX_PATTERN.test(text)
              ? `'${text}`
              : text;
          return `"${safe.replaceAll('"', '""')}"`;
        })
        .join(','),
    )
    .join('\r\n');
}

/** Share of a period's usage, to one decimal; zero when nothing was used. */
export function usageSharePercent(used: number, total: number): number {
  return total > 0 ? Math.round((used / total) * 1000) / 10 : 0;
}

export function usageDailySeries(
  daily: ICostReportDailyTotals[],
  from: string,
  to: string,
) {
  const byDate = new Map(daily.map((row) => [row.date.slice(0, 10), row]));
  const end = new Date(to.slice(0, 10)).getTime();
  const total = daily.reduce((sum, row) => sum + row.creditsUsed, 0);
  const points = [];
  for (
    let time = new Date(from.slice(0, 10)).getTime();
    time <= end;
    time += 86_400_000
  ) {
    const date = new Date(time).toISOString().slice(0, 10);
    const row = byDate.get(date);
    points.push({
      date,
      generationCount: row?.generationCount ?? 0,
      usageShare: usageSharePercent(row?.creditsUsed ?? 0, total),
    });
  }
  return points;
}
