import type { CredentialPatch } from '@api/collections/credentials/credential.types';
import { traced } from '@libs/tracing/traced';
import { ConflictException } from '@nestjs/common';

type BulkCredentialWriter = {
  patchAll(
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
  ): Promise<{ modifiedCount: number }>;
};

/**
 * Writes `update` only while the row is still the one the caller read: the
 * write matches on the `updatedAt` it saw, so a write that landed in between
 * (another worker storing a refreshed token) wins and this one does nothing.
 * Returns whether the row was written.
 */
export const patchCredentialIfUnchanged = traced(
  'patchCredentialIfUnchanged',
  async (
    store: BulkCredentialWriter,
    id: string,
    organizationId: string,
    expectedUpdatedAt: Date,
    update: CredentialPatch,
  ): Promise<boolean> => {
    try {
      const { modifiedCount } = await store.patchAll(
        { id, isDeleted: false, organizationId, updatedAt: expectedUpdatedAt },
        update,
      );

      return modifiedCount > 0;
    } catch (error) {
      // The row changed between the bulk write's own read and its update.
      if (error instanceof ConflictException) {
        return false;
      }
      throw error;
    }
  },
);
