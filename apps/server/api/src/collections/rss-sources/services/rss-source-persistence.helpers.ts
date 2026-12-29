import { parseContractInput } from '@api/shared/utils/parse-contract-input.util';
import { CredentialPlatform, parsePlatform } from '@genfeedai/contracts';
import type {
  PersistRssSourceInput,
  RssTargetChannel,
  UpdateRssSourceInput,
} from '@genfeedai/contracts/api-types/contracts/rss-sources.contract';
import {
  persistRssSourceInputSchema,
  rssTargetChannelSchema,
  updateRssSourceInputSchema,
} from '@genfeedai/contracts/api-types/contracts/rss-sources.contract';
import { readRecord } from '@genfeedai/utils/data/extract.util';

export type StoredRssSourceRow = {
  approvalMode: string;
  brandId: string | null;
  createdAt: Date;
  failedCount: number;
  feedUrl: string;
  id: string;
  importedCount: number;
  importPolicy: string;
  isDeleted: boolean;
  isEnabled: boolean;
  label: string;
  lastError: string | null;
  lastPolledAt: Date | null;
  organizationId: string;
  skippedCount: number;
  targetChannels: unknown;
  timezone: string;
  updatedAt: Date;
  userId: string;
};

export type StoredPostingSignatureRow = {
  body: string;
  id: string;
  isEnabled: boolean;
  platforms: string[];
};

export function parseCreateRssSourceInput(
  value: unknown,
): PersistRssSourceInput {
  return parseContractInput(
    persistRssSourceInputSchema,
    value,
    'Invalid RSS source payload',
  );
}

export function parseUpdateRssSourceInput(
  value: unknown,
): UpdateRssSourceInput {
  return parseContractInput(
    updateRssSourceInputSchema,
    value,
    'Invalid RSS source payload',
  );
}

export function parseStoredTargetChannels(value: unknown): RssTargetChannel[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((entry) => {
    const parsed = rssTargetChannelSchema.safeParse(entry);
    return parsed.success ? [parsed.data] : [];
  });
}

export function toCredentialPlatform(
  value: string,
): CredentialPlatform | undefined {
  return parsePlatform(value);
}

/** The text of an error, or of the failure a workflow step hands on. */
export function errorMessage(failure: unknown): string {
  if (failure instanceof Error) return failure.message;
  const { error } = readRecord(failure);
  return typeof error === 'string' && error ? error : 'Unknown RSS poll error';
}

/** Counts what became of each entry of a feed, from its workflow's results. */
export function summarizeItemRuns(results: unknown): {
  failed: number;
  firstError: string | null;
  imported: number;
  skipped: number;
} {
  const summary = {
    failed: 0,
    firstError: null as string | null,
    imported: 0,
    skipped: 0,
  };
  for (const run of Array.isArray(results) ? results : []) {
    const { result, status } = readRecord(run);
    if (status === 'failed') {
      summary.failed += 1;
      summary.firstError ??= errorMessage(run);
      continue;
    }
    const { outcome } = readRecord(result);
    if (outcome === 'imported' || outcome === 'skipped') summary[outcome] += 1;
  }
  return summary;
}
