import { getActionOriginContext } from '@api/action-origin/action-origin.context';
import {
  assertYoutubeAvailable,
  isYoutubePlatform,
  type YoutubeAccessSource,
} from '@api/action-origin/youtube-app-only.policy';
import {
  isInteractiveApprovalOrigin,
  readProvenanceGenerationEntry,
  readProvenanceOrigin,
  readProvenanceThreadConfirmed,
  readProvenanceYoutubeApprovalId,
} from '@api/publish-approvals/publish-approval-action-origin';
import { ActionOrigin } from '@genfeedai/contracts';
import { ConflictException } from '@nestjs/common';

/**
 * What YouTube makes the person approve themselves. The YouTube API Services
 * Developer Policies (III.E.3.d, III.I.2, III.I.15) do not let an MCP server, API
 * or agent act on YouTube for a user without that user's prior, express consent
 * to each action, so the approval has to be a member's own in the Genfeed app.
 * A comment reply workflow counts as that consent once a member saves it in
 * the app with Auto-send on: they set what triggers it and what it says, so
 * each reply it sends is the one they asked for. A version an agent, MCP or
 * the API saved, or Auto-send off, leaves the reply as an Inbox draft.
 */
export type YoutubeMemberAction = 'edit' | 'reply' | 'upload';

const ACTION_LABELS: Record<YoutubeMemberAction, string> = {
  edit: 'edit',
  reply: 'reply',
  upload: 'upload',
};

/** Raised when a YouTube action did not start from a member's own request in the app. */
export class YoutubeMemberApprovalRequiredException extends ConflictException {
  public readonly action: YoutubeMemberAction;

  constructor(action: YoutubeMemberAction) {
    const detail = `A member must approve this YouTube ${ACTION_LABELS[action]} in the Genfeed app. Open the item in the app and approve it there.`;
    super({
      action,
      code: 'youtube_member_approval_required',
      detail,
      message: detail,
      title: 'YouTube needs a member to approve',
    });
    this.action = action;
  }
}

/** What says a member answered for a YouTube call: where it started, and any card approval. */
export interface YoutubeApprovalSource extends YoutubeAccessSource {
  /** The MCP approval the member answered Approve on, proven by the MCP adapter. */
  youtubeApprovalId?: string | undefined;
  /** The in-app agent acted after the member pressed Approve on its card in the thread. */
  isMemberConfirmedInThread?: boolean | undefined;
}

/**
 * Lets a YouTube upload, edit or reply through only when a member answered for
 * it: a request they made in the Genfeed app, an Approve they pressed on
 * the approval card of their own MCP client (the adapter proves that, a model
 * cannot), or on a card in the Genfeed thread (the server sets that). Anything else that came through MCP, an API key, an agent, a
 * workflow or a bot waits for the member. `source` is what an earlier approval
 * recorded, when the check runs later than the request that made it.
 */
export function assertYoutubeMemberApproval(
  action: YoutubeMemberAction,
  source: YoutubeApprovalSource = getActionOriginContext(),
): void {
  // Outside callers never reach YouTube, approved or not (youtube-app-only.policy).
  assertYoutubeAvailable(source);
  if (isInteractiveApprovalOrigin(source.origin)) return;
  if (source.origin === ActionOrigin.MCP && source.youtubeApprovalId) return;
  if (source.origin === ActionOrigin.AGENT && source.isMemberConfirmedInThread)
    return;
  throw new YoutubeMemberApprovalRequiredException(action);
}

/**
 * The check again when a stored approval is claimed for execution: it reads
 * what the approval recorded when it was minted, never the claiming request.
 */
export function assertYoutubeUploadStillApproved(
  platform: unknown,
  provenance: unknown,
): void {
  if (!isYoutubePlatform(platform)) return;
  assertYoutubeMemberApproval('upload', {
    generationEntry: readProvenanceGenerationEntry(provenance),
    isMemberConfirmedInThread: readProvenanceThreadConfirmed(provenance),
    origin: readProvenanceOrigin(provenance),
    youtubeApprovalId: readProvenanceYoutubeApprovalId(provenance),
  });
}
