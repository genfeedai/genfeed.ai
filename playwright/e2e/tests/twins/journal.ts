import type { JournalEntry } from '../../../../packages/twins/src/journal';

/**
 * Reads the twin engine's journal through its control server. The launcher
 * (`scripts/twins/run-twins-e2e.mjs`) exports the URL; a spec that runs
 * without it is a setup error, not a skip.
 */
function controlUrl(): string {
  const url = process.env.TWINS_CONTROL_URL;
  if (!url) {
    throw new Error(
      'TWINS_CONTROL_URL is not set. Run the twin project through `bun run test:e2e:twins`.',
    );
  }
  return url;
}

export interface TwinJournalFilter {
  host?: string;
  twin?: string;
  unmatched?: boolean;
}

export async function readJournal(
  filter: TwinJournalFilter = {},
): Promise<JournalEntry[]> {
  const query = new URLSearchParams();
  if (filter.host) {
    query.set('host', filter.host);
  }
  if (filter.twin) {
    query.set('twin', filter.twin);
  }
  if (filter.unmatched !== undefined) {
    query.set('unmatched', String(filter.unmatched));
  }
  const response = await fetch(`${controlUrl()}/journal?${query}`);
  if (!response.ok) {
    throw new Error(`Twin journal answered ${response.status}.`);
  }
  const body = (await response.json()) as { entries: JournalEntry[] };
  return body.entries;
}

export async function resetTwins(): Promise<void> {
  const response = await fetch(`${controlUrl()}/reset`, { method: 'POST' });
  if (!response.ok) {
    throw new Error(`Twin reset answered ${response.status}.`);
  }
}
