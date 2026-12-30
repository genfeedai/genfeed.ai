import { TurboRunItemStatus } from '@genfeedai/contracts';
import type {
  IReviewInboxItem,
  ITurboRunSummary,
} from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';
import {
  getNextPiece,
  isPieceSelectable,
  splitDraftText,
  toDraftPieces,
  toRequestPieces,
} from './review-piece.helpers';

const pieces = toDraftPieces([
  {
    id: 'run-1',
    items: ['a', 'b', 'c'].map((id) => ({
      id,
      status: TurboRunItemStatus.COMPLETED,
    })),
  } as unknown as ITurboRunSummary,
]);

function isRequestSelectable(overrides: Partial<IReviewInboxItem>) {
  const [piece] = toRequestPieces([
    {
      batchCount: null,
      id: 'r1',
      isResolvable: true,
      kind: 'mcp_approval',
      ...overrides,
    } as IReviewInboxItem,
  ]);
  return piece ? isPieceSelectable(piece) : null;
}

describe('getNextPiece', () => {
  it.each([
    [0, 'b'],
    [1, 'c'],
    // After the last one the reviewer steps back instead of losing the page.
    [2, 'b'],
  ])('from piece %i goes to %s', (index, next) => {
    expect(getNextPiece(pieces, pieces[index])?.id).toBe(next);
  });

  it('has nowhere to go from the only piece', () => {
    expect(getNextPiece(pieces.slice(0, 1), pieces[0])).toBeNull();
  });
});

describe('isPieceSelectable', () => {
  it('keeps what must be read or answered out of a bulk decision', () => {
    expect(isRequestSelectable({})).toBe(true);
    expect(isRequestSelectable({ batchCount: 7 })).toBe(false);
    expect(isRequestSelectable({ isResolvable: false })).toBe(false);
    expect(isRequestSelectable({ kind: 'agent_input_request' })).toBe(false);
  });
});

describe('splitDraftText', () => {
  it('titles an article with its first block and drops the markup', () => {
    expect(
      splitDraftText('<h1>Post daily</h1><p>First.</p><p>Second.</p>'),
    ).toEqual({ excerpt: 'First. Second.', title: 'Post daily' });
  });

  it('keeps the spacing of plain text that holds a placeholder', () => {
    expect(
      splitDraftText('Steps for <your-name>\n\n1.  Save\n    clip.png'),
    ).toEqual({
      excerpt: '1.  Save     clip.png',
      title: 'Steps for <your-name>',
    });
  });

  it('leaves a one-paragraph post without an excerpt', () => {
    expect(splitDraftText('  Just this  ')).toEqual({
      excerpt: '',
      title: 'Just this',
    });
  });
});
