import type {
  IReviewInboxItem,
  ITurboRunSummary,
} from '@genfeedai/contracts/interfaces';
import { stripHtmlToPlainText } from '@helpers/security/strip-html.helper';
import type {
  ReviewDraftPiece,
  ReviewPiece,
  ReviewPieceRef,
  ReviewRequestPiece,
} from '@/props/publishing/review-queue.props';
import { isReadyToReview } from './review-state';

const READING_FORMATS: ReadonlySet<string> = new Set(['article', 'newsletter']);
const HTML_TAG_PATTERN = /<[a-z][^<>]*>/i;
const PARAGRAPH_BREAK_PATTERN = /\n+/;

/** Unique across drafts and requests, for selection and React keys. */
export function getPieceKey(piece: Pick<ReviewPiece, 'id' | 'kind'>): string {
  return `${piece.kind}:${piece.id}`;
}

export function toPieceRef(piece: ReviewPiece): ReviewPieceRef {
  return {
    id: piece.id,
    kind: piece.kind,
    turboRunId: piece.kind === 'draft' ? piece.run.id : null,
  };
}

export function toDraftPieces(
  runs: readonly ITurboRunSummary[],
): ReviewDraftPiece[] {
  return runs.flatMap((run) =>
    (run.items ?? []).map((item) => ({
      id: item.id,
      item,
      kind: 'draft' as const,
      run,
    })),
  );
}

export function toRequestPieces(
  requests: readonly IReviewInboxItem[],
): ReviewRequestPiece[] {
  return requests.map((request) => ({
    id: request.id,
    kind: 'request' as const,
    request,
  }));
}

export function findPiece<TPiece extends ReviewPiece>(
  pieces: readonly TPiece[],
  ref: ReviewPieceRef | null,
): TPiece | null {
  return ref
    ? (pieces.find((piece) => piece.id === ref.id && piece.kind === ref.kind) ??
        null)
    : null;
}

/** Where the reviewer lands once `piece` leaves the queue. */
export function getNextPiece(
  pieces: readonly ReviewPiece[],
  piece: ReviewPiece,
): ReviewPiece | null {
  const index = pieces.findIndex(
    (candidate) => getPieceKey(candidate) === getPieceKey(piece),
  );
  return pieces[index + 1] ?? pieces[index - 1] ?? null;
}

/**
 * Whether a piece can be part of a bulk decision. A scheduled week is read on
 * its own page first, and an agent question is answered, never approved.
 */
export function isPieceSelectable(piece: ReviewPiece): boolean {
  return piece.kind === 'draft'
    ? isReadyToReview(piece.item)
    : piece.request.isResolvable &&
        piece.request.batchCount === null &&
        piece.request.kind !== 'agent_input_request';
}

/** Long text that is read as a page, not as a post on a network. */
export function isReadingFormat(format: string | undefined): boolean {
  return READING_FORMATS.has(String(format ?? '').toLowerCase());
}

export function isHtmlText(text: string): boolean {
  return HTML_TAG_PATTERN.test(text);
}

/** A card's heading and excerpt: the first paragraph, then what follows it. */
export function splitDraftText(text: string): {
  excerpt: string;
  title: string;
} {
  const plainText = (
    isHtmlText(text) ? stripHtmlToPlainText(text) : text
  ).trim();
  const [title = '', ...rest] = plainText.split(PARAGRAPH_BREAK_PATTERN);
  return { excerpt: rest.join(' ').trim(), title: title.trim() };
}
