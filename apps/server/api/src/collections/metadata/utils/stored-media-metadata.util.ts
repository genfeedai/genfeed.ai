import { pickDefinedFields } from '@api/shared/utils/object/pick-defined-fields.util';
import type { IFileMetadata } from '@genfeedai/contracts/interfaces';

const STORED_MEDIA_METADATA_FIELDS = [
  'duration',
  'hasAudio',
  'height',
  'size',
  'width',
] as const;

/**
 * Keeps the measurements a files response shares with the metadata row. The
 * object key belongs to the ingredient and the URL is derived from it, so the
 * row has no column for either and Prisma rejects the whole update.
 */
export function toStoredMediaMetadata(
  file: IFileMetadata,
): Pick<IFileMetadata, (typeof STORED_MEDIA_METADATA_FIELDS)[number]> {
  return pickDefinedFields(file, STORED_MEDIA_METADATA_FIELDS);
}
