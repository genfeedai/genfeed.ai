import type {
  McpCardFact,
  McpCardView,
} from '@mcp/shared/interfaces/mcp-app.interface';
import { MOVE_REFUSAL_TEXT } from '@mcp/shared/utils/asset-move-text.util';
import {
  channelLabel,
  fact,
  record,
  rows,
  safeCardUrl,
  single,
  summaryCard,
  text,
  words,
} from '@mcp/ui/card-fields';

/** Receipts for deleting a post or a Library asset, and for moving assets. */

const KEPT_MEDIA_TEXT: Readonly<Record<string, string>> = {
  'not-editable': 'you cannot edit it',
  'used-by-another-post': 'another post uses it',
};

/** Statuses of a post that has not reached its network yet. */
const UNPUBLISHED_STATUSES: ReadonlySet<string> = new Set([
  'draft',
  'pending',
  'scheduled',
]);

function files(count: number): string {
  return `${count} ${count === 1 ? 'file' : 'files'}`;
}

/** How many rows share each reason: `2 files, another post uses it`. */
function reasonFacts(
  label: string,
  values: Record<string, unknown>[],
  reasons: Readonly<Record<string, string>>,
): McpCardFact[] {
  const counts = new Map<string, number>();
  for (const value of values) {
    const code = text(value, 'reason');
    const reason = reasons[code] ?? words(code).toLowerCase();
    counts.set(reason, (counts.get(reason) ?? 0) + 1);
  }
  return fact(
    label,
    [...counts]
      .map(([reason, count]) =>
        [files(count), reason].filter(Boolean).join(', '),
      )
      .join('; '),
  );
}

/** `edit_published_post`: whether the live network copy changed or only Genfeed's stored copy. */
export function buildPostEditView(data: Record<string, unknown>): McpCardView {
  const platform = text(data, 'platform');
  const channel = platform ? channelLabel(platform) : 'the network';
  const isPlatformEdited = data.editedOnPlatform === true;
  const publishedUrl = text(data, 'publishedUrl');
  const draftUrl = text(data, 'draftUrl');
  const url = safeCardUrl(draftUrl || publishedUrl);
  const copy = draftUrl ? 'draft' : 'live post';
  const title = isPlatformEdited ? 'Post edited' : 'Genfeed copy updated';
  return single(
    title,
    summaryCard(
      title,
      [
        ...fact('Channel', platform ? channel : ''),
        ...fact(
          `On ${channel}`,
          isPlatformEdited ? 'Edited there too' : 'Not changed (Genfeed only)',
        ),
        ...fact('Title', text(data, 'label')),
      ],
      {
        description: isPlatformEdited
          ? `The ${copy} on ${channel} and its Genfeed record now hold the updated text.`
          : `Only Genfeed's stored copy was updated. The copy on ${channel} was not changed by Genfeed.`,
        id: text(data, 'postId'),
        status: 'completed',
        ...(url
          ? {
              linkLabel: draftUrl
                ? `Open draft on ${channel}`
                : `Open on ${channel}`,
              url,
            }
          : {}),
      },
    ),
  );
}

/** `delete_post`: what is gone, and whether a copy is still on the network. */
export function buildPostRemovalView(
  data: Record<string, unknown>,
): McpCardView {
  const verified = record(data.verified);
  const media = record(data.media);
  const deletedMedia = Array.isArray(media.deleted) ? media.deleted.length : 0;
  const platform = text(data, 'platform');
  const channel = platform ? channelLabel(platform) : 'the network';
  const previousStatus = text(data, 'previousStatus').toLowerCase();
  const publishedUrl = text(data, 'publishedUrl');
  const draftUrl = text(data, 'draftUrl');
  const isOffNetwork = data.deletedOnPlatform === true;
  const isDraftLeft = !isOffNetwork && Boolean(draftUrl);
  const isKnownUnpublished =
    text(data, 'platformDeletion') === 'not-published' ||
    (!publishedUrl && UNPUBLISHED_STATUSES.has(previousStatus));
  const isStillLive =
    !isOffNetwork &&
    !isKnownUnpublished &&
    (previousStatus === 'public' || Boolean(publishedUrl));
  const isPostGone = verified.postGone === true;
  const isConfirmed = isPostGone && verified.mediaGone === true;
  const title = isPostGone ? 'Post deleted' : 'Post not confirmed deleted';
  const url = isDraftLeft
    ? safeCardUrl(draftUrl)
    : isStillLive
      ? safeCardUrl(publishedUrl)
      : undefined;
  return single(
    title,
    summaryCard(
      title,
      [
        ...fact('Channel', platform ? channel : ''),
        ...fact(
          'Was',
          previousStatus === 'public' ? 'Published' : words(previousStatus),
        ),
        ...fact(
          `On ${channel}`,
          isOffNetwork
            ? 'Deleted there too'
            : isStillLive
              ? 'Still live'
              : isDraftLeft
                ? 'Draft still there'
                : isKnownUnpublished
                  ? 'Never published'
                  : 'Not checked',
        ),
        ...fact('Media deleted', deletedMedia ? files(deletedMedia) : ''),
        ...reasonFacts('Media kept', rows(media.kept), KEPT_MEDIA_TEXT),
      ],
      {
        description: !isPostGone
          ? 'Genfeed still finds this post. Check your posts before you rely on it being gone.'
          : !isConfirmed
            ? 'The post is gone, but some of its media is still in your Library.'
            : isStillLive
              ? `The post is gone from Genfeed. The copy on ${channel} is still live.`
              : isDraftLeft
                ? `The post is gone from Genfeed. The draft is still on ${channel}; delete it there.`
                : '',
        id: text(data, 'postId'),
        status: isConfirmed ? 'completed' : 'needs_attention',
        ...(url
          ? {
              linkLabel: isDraftLeft
                ? `Open draft on ${channel}`
                : `Open on ${channel}`,
              url,
            }
          : {}),
      },
    ),
  );
}

/** `delete_asset`: whether the Library file is really gone. */
export function buildAssetRemovalView(
  data: Record<string, unknown>,
): McpCardView {
  const isGone = data.verified === true;
  const title = isGone
    ? 'Library file deleted'
    : 'Library file not confirmed deleted';
  return single(
    title,
    summaryCard(title, [], {
      description: isGone
        ? 'It is gone from your Library. Posts that already use it keep it.'
        : 'Genfeed still finds this file. Check your Library before you rely on it being gone.',
      id: text(data, 'assetId'),
      status: isGone ? 'completed' : 'needs_attention',
    }),
  );
}

/** `move_library_assets`: what moved, what stayed and what the move changed. */
export function buildAssetMoveView(data: Record<string, unknown>): McpCardView {
  const moved = rows(data.moved);
  const refused = rows(data.refused);
  const countOf = (isChanged: (row: Record<string, unknown>) => boolean) => {
    const count = moved.filter(isChanged).length;
    return count ? files(count) : '';
  };
  const title = moved.length
    ? 'Library files moved'
    : 'No Library files were moved';
  return single(
    title,
    summaryCard(
      title,
      [
        ...fact('Moved', files(moved.length)),
        ...reasonFacts('Not moved', refused, MOVE_REFUSAL_TEXT),
        ...fact(
          'Lost tags',
          countOf(
            (row) =>
              Array.isArray(row.droppedTagIds) && row.droppedTagIds.length > 0,
          ),
        ),
        ...fact(
          'Not in a folder',
          countOf((row) => row.folderId === null),
        ),
        ...fact(
          'Character removed',
          countOf((row) => row.isCharacterCleared === true),
        ),
      ],
      {
        id: 'library-move',
        status:
          refused.length || !moved.length ? 'needs_attention' : 'completed',
      },
    ),
  );
}
