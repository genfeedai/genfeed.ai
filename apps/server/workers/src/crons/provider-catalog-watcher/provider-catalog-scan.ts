import type { ModelsService } from '@api/collections/models/services/models.service';
import type { IModelDiscoveryInput } from '@workers/interfaces/model-discovery.interface';
import type { ModelDiscoveryService } from '@workers/services/model-discovery.service';

/** The most drafts one run adds, so a provider's first scan cannot flood the review queue. */
export const MAX_DRAFTS_PER_RUN = 25;

/** Fetch a provider's public model list; null when it could not be read. */
export async function fetchProviderJson(
  url: string,
  fetcher: typeof fetch = globalThis.fetch,
): Promise<unknown | null> {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const response = await fetcher(url, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(30_000),
      });
      if (response.ok) return await response.json();
      // A 4xx will not change on a retry.
      if (response.status >= 400 && response.status < 500) return null;
    } catch {
      // Retried once, then reported as unreadable by the caller.
    }
  }
  return null;
}

/** Endpoints and keys the registry already holds for a provider. A deleted row's key is skipped later by the draft step. */
export async function loadKnownProviderModels(
  modelsService: ModelsService,
  provider: string,
): Promise<Set<string>> {
  const rows = await modelsService.prisma.model.findMany({
    select: { endpoint: true, key: true },
    where: { isDeleted: false, organizationId: null, provider },
  });
  return new Set(rows.flatMap((row) => [row.endpoint, row.key]));
}

export interface CatalogDraftOutcome {
  /** Entries the registry did not have and the run left for the next one. */
  deferred: number;
  /** providerUrl is the provider's own page for the draft, as the draft stores it. */
  drafted: { category: string; modelKey: string; providerUrl: string }[];
  failed: string[];
}

/**
 * Draft every entry the registry lacks, up to the per-run cap. Drafts are
 * inactive and pending: an operator approves them, never this scan.
 */
export async function draftNewCatalogEntries<
  TEntry extends { endpoint: string },
>(
  discovery: ModelDiscoveryService,
  entries: readonly TEntry[],
  known: ReadonlySet<string>,
  toInput: (entry: TEntry) => IModelDiscoveryInput,
  afterDraft?: (entry: TEntry, draftId: string) => Promise<void>,
): Promise<CatalogDraftOutcome> {
  const outcome: CatalogDraftOutcome = { deferred: 0, drafted: [], failed: [] };
  const fresh = entries.filter((entry) => !known.has(entry.endpoint));
  for (const entry of fresh) {
    if (outcome.drafted.length >= MAX_DRAFTS_PER_RUN) {
      outcome.deferred++;
      continue;
    }
    try {
      const input = toInput(entry);
      const draft = await discovery.createDraftModel(input);
      if (!draft) continue;
      await afterDraft?.(entry, draft.id);
      outcome.drafted.push({
        category: input.category,
        modelKey: draft.key,
        providerUrl: input.providerUrl,
      });
    } catch {
      outcome.failed.push(entry.endpoint);
    }
  }
  return outcome;
}
