import type { CredentialPlatform } from '@genfeedai/contracts';
import type {
  CredentialDocument,
  CredentialFindAllOptions,
  CredentialFindAllQuery,
  CredentialFindAllResult,
  CredentialPatch,
  CredentialQuery,
  ResolveBrandAccountOptions,
} from './credential.types';

/** Provider-facing credential persistence boundary. */
export interface ServerCredentialStore {
  findAll(
    query: CredentialFindAllQuery,
    options: CredentialFindAllOptions,
  ): Promise<CredentialFindAllResult>;
  findBrandAccounts(
    organizationId: string,
    brandId: string,
    platform: CredentialPlatform,
  ): Promise<CredentialDocument[]>;
  findConnectedAccounts(
    organizationId: string,
    brandId: string,
    platform: CredentialPlatform,
  ): Promise<CredentialDocument[]>;
  findOne(query: CredentialQuery): Promise<CredentialDocument | null>;
  mergeWarmupSignals(
    id: string,
    organizationId: string,
    signals: Record<string, unknown>,
  ): Promise<void>;
  patch(id: string, update: CredentialPatch): Promise<CredentialDocument>;
  resolveBrandAccount(
    options: ResolveBrandAccountOptions,
  ): Promise<CredentialDocument | null>;
}

/**
 * A write that loses to any write since the caller read the row. Kept apart
 * from `ServerCredentialStore`: only a caller that must not overwrite a peer's
 * write (a token refresh disconnecting a channel) needs it.
 */
export interface ConditionalCredentialWriter {
  /** Writes only if the row's `updatedAt` is still the one the caller read. */
  patchIfUnchanged(
    id: string,
    organizationId: string,
    expectedUpdatedAt: Date,
    update: CredentialPatch,
  ): Promise<boolean>;
}
