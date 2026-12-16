import { quoteSnapshotHash } from '@api/helpers/utils/credits/quote-snapshot.util';
import type { ByokProvider } from '@genfeedai/contracts';

export function byokCredentialId(
  organizationId: string,
  provider: ByokProvider,
  entry: { apiKey: string; apiSecret?: string },
): string {
  return quoteSnapshotHash({
    version: 1,
    organizationId,
    provider,
    encryptedApiKey: entry.apiKey,
    encryptedApiSecret: entry.apiSecret,
  });
}
