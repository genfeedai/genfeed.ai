import { isEntityId } from '@api/helpers/validation/entity-id.validator';
import { BadRequestException } from '@nestjs/common';

/** Ad ids are numbers, or on X letters and digits. They go into provider queries. */
const AD_ID = /^[a-z0-9]+$/i;
/** Meta reads at most 50 objects by id in one request. */
const MAX_AD_IDS = 50;

export function assertAdAccount(
  credentialId: unknown,
  adAccountId: unknown,
): void {
  if (
    !isEntityId(credentialId) ||
    typeof adAccountId !== 'string' ||
    !adAccountId.trim()
  ) {
    throw new BadRequestException('A credential and ad account are required.');
  }
}

/** The ads named by a comma-separated `adIds` query value. */
export function parseAdIds(adIds: unknown): string[] {
  const ids = typeof adIds === 'string' ? [...new Set(adIds.split(','))] : [];
  if (
    ids.length === 0 ||
    ids.length > MAX_AD_IDS ||
    !ids.every((id) => AD_ID.test(id))
  ) {
    throw new BadRequestException(
      `Expected 1 to ${MAX_AD_IDS} ad ids, separated by commas.`,
    );
  }
  return ids;
}
