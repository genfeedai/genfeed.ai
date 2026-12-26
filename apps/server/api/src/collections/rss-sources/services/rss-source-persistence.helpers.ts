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

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown RSS poll error';
}
