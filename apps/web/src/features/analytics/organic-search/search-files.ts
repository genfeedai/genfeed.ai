import type { OrganicSearchResult } from '@genfeedai/contracts/interfaces';
import Papa from 'papaparse';

export function downloadArchive(
  rows: NonNullable<OrganicSearchResult['archive']>,
) {
  const csv = Papa.unparse(
    {
      fields: ['date', 'scope', 'clicks', 'impressions', 'ctr', 'position'],
      data: rows.map((row) => [
        row.day,
        row.generativeAi ? 'generativeAi' : 'web',
        row.clicks,
        row.impressions,
        row.impressions ? row.clicks / row.impressions : null,
        row.position,
      ]),
    },
    { escapeFormulae: true },
  );
  const url = URL.createObjectURL(
    new Blob([csv], { type: 'text/csv;charset=utf-8' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = 'search-console.csv';
  link.click();
  URL.revokeObjectURL(url);
}

const COUNT = /^(?:\d+|\d{1,3}(?:,\d{3})+)$/;
const PERCENT = /^(?:100(?:\.0+)?|\d{1,2}(?:\.\d+)?)%$/;
const shares = ['share of authority', 'citation share', 'impression share'];
const labels = [
  'date',
  'day',
  'page',
  'url',
  'cited page',
  'topic',
  'discovery topic',
  'grounding query',
  'query',
  'opportunity query',
];
const counts = [
  'citations',
  'competing citations',
  'total citations',
  'citation count',
  'page citations',
  'mentions',
  'website clicks',
  'clicks',
];

export function readCitations(csv: string) {
  const { data, errors } = Papa.parse<string[]>(csv, {
    skipEmptyLines: 'greedy',
    delimitersToGuess: [',', '\t', ';'],
  });
  const headers =
    data.shift()?.map((value) => value.trim().toLowerCase()) ?? [];
  const label = headers.findIndex((key) => labels.includes(key));
  const metrics = headers.flatMap((name, index) =>
    counts.includes(name) || shares.includes(name) ? [{ name, index }] : [],
  );
  if (
    errors.length ||
    label < 0 ||
    !metrics.length ||
    !data.length ||
    new Set(headers).size !== headers.length
  )
    throw new Error('Invalid columns');
  const rows = data.map((row, sourceRow) => {
    if (row.length !== headers.length || !row[label]?.trim())
      throw new Error('Invalid row');
    const values = metrics.map(({ index, name }) => {
      const raw = row[index].trim();
      if (shares.includes(name)) {
        if (!PERCENT.test(raw)) throw new Error('Invalid share');
        return Number(raw.slice(0, -1));
      }
      if (
        !COUNT.test(raw) ||
        !Number.isSafeInteger(Number(raw.replaceAll(',', '')))
      )
        throw new Error('Invalid count');
      return Number(raw.replaceAll(',', ''));
    });
    return { sourceRow, label: row[label], values };
  });
  return {
    label: headers[label],
    metrics: metrics.map((m) =>
      shares.includes(m.name) ? `${m.name} (%)` : m.name,
    ),
    rows: rows.sort((a, b) => b.values[0] - a.values[0]),
  };
}
