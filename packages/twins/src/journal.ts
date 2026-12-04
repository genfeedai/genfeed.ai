export interface JournalEntry {
  id: string;
  /** ISO time the request reached the engine. */
  at: string;
  method: string;
  host: string;
  path: string;
  query: string;
  requestHeaders: Record<string, string>;
  requestBody: string | null;
  /** `null` while the answer is in flight or when the client aborted. */
  status: number | null;
  responseBody: string | null;
  /** Name of the twin that answered; `null` when no twin serves the host. */
  twin: string | null;
  isAborted: boolean;
}

export const BODY_LIMIT_BYTES = 64 * 1024;

const REDACTED = 'redacted';
const SENSITIVE_HEADER =
  /^(?:authorization|cookie|set-cookie|proxy-authorization|x-api-key|api-key|xi-api-key|stripe-signature|x-hub-signature(?:-256)?)$/iu;

export function redactHeaders(
  headers: Record<string, string | string[] | undefined>,
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined) {
      continue;
    }
    result[name] = SENSITIVE_HEADER.test(name)
      ? REDACTED
      : Array.isArray(value)
        ? value.join(', ')
        : value;
  }
  return result;
}

const TRAILING_BROKEN_CHARACTER = /\uFFFD+$/u;

/** Keeps at most `BODY_LIMIT_BYTES` of UTF-8, cut at a whole character. */
export function truncateBody(text: string): string {
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.length <= BODY_LIMIT_BYTES) {
    return text;
  }
  const kept = bytes
    .subarray(0, BODY_LIMIT_BYTES)
    .toString('utf8')
    .replace(TRAILING_BROKEN_CHARACTER, '');
  return `${kept}…[truncated]`;
}

export class Journal {
  private entries = new Map<string, JournalEntry>();

  add(entry: JournalEntry): void {
    this.entries.set(entry.id, entry);
  }

  get(id: string): JournalEntry | undefined {
    return this.entries.get(id);
  }

  list(filter: { host?: string; twin?: string; unmatched?: boolean } = {}) {
    return [...this.entries.values()].filter(
      (entry) =>
        (filter.host === undefined || entry.host === filter.host) &&
        (filter.twin === undefined || entry.twin === filter.twin) &&
        (filter.unmatched === undefined ||
          (entry.twin === null) === filter.unmatched),
    );
  }

  clear(): void {
    this.entries.clear();
  }
}
