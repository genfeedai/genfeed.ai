import { PRISMA_MODEL_METADATA } from '@genfeedai/prisma/testing';

const METADATA_FIELDS = new Set(PRISMA_MODEL_METADATA.Metadata.allFields);

/**
 * Stands in for the metadata table. Like Prisma, it refuses the whole write
 * when one field is not a column, so a storage key sent to metadata fails here
 * as it does in production.
 */
export function metadataTableWorld(
  rows: Map<string, Record<string, unknown>> = new Map(),
) {
  return {
    patch: async (id: string, update: object) => {
      for (const field of Object.keys(update)) {
        if (!METADATA_FIELDS.has(field)) {
          throw new Error(`Unknown argument \`${field}\``);
        }
      }
      const row = { ...rows.get(id), ...update };
      rows.set(id, row);
      return row;
    },
    rows,
  };
}
