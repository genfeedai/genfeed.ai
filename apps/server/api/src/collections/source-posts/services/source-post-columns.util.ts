import type { SourcePostKind } from '@genfeedai/contracts';
import {
  readSourcePostReferences,
  type SourcePostPublicationInput,
  toSourcePostKind,
} from '@helpers/content/source-post-publication.helper';

/**
 * What a collected item is and which posts it names. Only what the collector
 * reported: a poorer provider must not blank what a better one stored.
 */
export function toSourcePostColumns(item: SourcePostPublicationInput): {
  inReplyToExternalId?: string;
  kind?: `${SourcePostKind}`;
  quotedExternalId?: string;
} {
  const kind = toSourcePostKind(item);
  const { inReplyToExternalId, quotedExternalId } = readSourcePostReferences(
    item.raw,
  );
  return {
    ...(inReplyToExternalId ? { inReplyToExternalId } : {}),
    ...(kind ? { kind } : {}),
    ...(quotedExternalId ? { quotedExternalId } : {}),
  };
}
