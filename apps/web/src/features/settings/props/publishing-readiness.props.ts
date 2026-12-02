import type {
  AccountPublishingContext,
  ICredential,
} from '@genfeedai/contracts/interfaces';

/** Publishing readiness of a brand's connected accounts. */
export interface PublishingReadinessSnapshot {
  contexts: AccountPublishingContext[];
  /** Connected accounts whose readiness could not be read. */
  failedCredentialIds: string[];
}

/** One connected account in the readiness table. */
export interface ReadinessRow {
  context: AccountPublishingContext | undefined;
  credential: ICredential;
  hasFailed: boolean;
}
