import { CredentialPlatform, TargetExecutionState } from '@genfeedai/contracts';
import type { IReleaseGroup } from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';
import {
  groupPublishingBoardItems,
  hasPublishingChannel,
  publishingBoardCardStatus,
  publishingBoardColumn,
  publishingBoardFailure,
  publishingBoardPreviewLine,
} from '@/features/posts/board/publishing-content-board.helpers';
import type { PublishingContentLibraryItem } from '@/features/posts/library/publishing-content-library.helpers';

function item(
  overrides: Partial<PublishingContentLibraryItem> = {},
): PublishingContentLibraryItem {
  return {
    channel: 'instagram',
    createdAt: '2026-08-08T10:00:00.000Z',
    id: 'post-1',
    status: 'draft',
    summary: '',
    title: 'Post',
    type: 'post',
    ...overrides,
  };
}

describe('publishingBoardColumn', () => {
  it.each([
    ['failed', 'attention'],
    ['draft', 'draft'],
    ['ready_for_review', 'review'],
    ['scheduled', 'scheduled'],
    ['paused', 'scheduled'],
    ['pending', 'scheduled'],
    ['queued', 'scheduled'],
    ['processing', 'scheduled'],
    ['publishing', 'scheduled'],
    ['published', 'published'],
    ['partially-published', 'published'],
    ['private', 'published'],
    ['unlisted', 'published'],
    ['cancelled', 'cancelled'],
    ['archived', 'other'],
    ['a-status-nobody-knows', 'other'],
  ])('puts %s in %s', (status, column) => {
    expect(publishingBoardColumn(item({ status }))).toBe(column);
  });

  it('keeps a draft the provider holds in Draft whatever its status says', () => {
    expect(
      publishingBoardColumn(
        item({ isProviderDraft: true, status: 'published' }),
      ),
    ).toBe('draft');
  });

  it('puts a draft someone has to approve in Review', () => {
    expect(publishingBoardColumn(item({ isAwaitingReview: true }))).toBe(
      'review',
    );
  });

  it('reads the delivery state of a lone post that kept its draft status', () => {
    const paused = item({ targetExecutionState: TargetExecutionState.PAUSED });
    expect(publishingBoardColumn(paused)).toBe('scheduled');
    expect(publishingBoardCardStatus(paused, 'scheduled')).toBe('paused');
    expect(
      publishingBoardColumn(
        item({ targetExecutionState: TargetExecutionState.CANCELLED }),
      ),
    ).toBe('cancelled');
  });
});

describe('publishingBoardCardStatus', () => {
  it('names every status its column title does not say', () => {
    expect(
      publishingBoardCardStatus(item({ status: 'scheduled' }), 'scheduled'),
    ).toBeNull();
    expect(
      publishingBoardCardStatus(item({ status: 'queued' }), 'scheduled'),
    ).toBe('queued');
    expect(
      publishingBoardCardStatus(item({ status: 'archived' }), 'other'),
    ).toBe('archived');
  });
});

describe('groupPublishingBoardItems', () => {
  it('always has the five columns, and Cancelled and Other only when used', () => {
    const five = ['attention', 'draft', 'review', 'scheduled', 'published'];
    expect([...groupPublishingBoardItems([]).keys()]).toEqual(five);
    expect([
      ...groupPublishingBoardItems([item({ status: 'cancelled' })]).keys(),
    ]).toEqual([...five, 'cancelled']);
    expect([
      ...groupPublishingBoardItems([item({ status: 'brand-new' })]).keys(),
    ]).toEqual([...five, 'other']);
  });

  it('never drops a post, whatever its status', () => {
    const items = ['draft', 'archived', 'brand-new', 'cancelled', ''].map(
      (status, index) => item({ id: `post-${index}`, status }),
    );
    expect([...groupPublishingBoardItems(items).values()].flat()).toHaveLength(
      items.length,
    );
  });
});

describe('publishingBoardFailure', () => {
  it('reads the channel that failed, not the first one', () => {
    const release = {
      targets: [
        {
          executionState: TargetExecutionState.PUBLISHED,
          id: 'a',
          platform: CredentialPlatform.INSTAGRAM,
        },
        {
          error: { code: 'unknown', message: ' Upload stopped ' },
          executionState: TargetExecutionState.FAILED,
          id: 'b',
          platform: CredentialPlatform.LINKEDIN,
        },
      ],
    } as unknown as IReleaseGroup;
    expect(publishingBoardFailure(item({ release }))).toMatchObject({
      message: 'Upload stopped',
      platform: CredentialPlatform.LINKEDIN,
    });
  });
});

describe('hasPublishingChannel', () => {
  it('knows the generic placeholder is no channel', () => {
    expect(hasPublishingChannel(item({ channel: 'social' }))).toBe(false);
    expect(
      hasPublishingChannel(item({ channel: 'social', channels: ['twitter'] })),
    ).toBe(true);
  });
});

describe('publishingBoardPreviewLine', () => {
  it.each([
    ['Launch post', 'First line of copy', 'First line of copy'],
    ['Three habits', 'Three habits. Write every day.', 'Write every day.'],
    [
      'Three habits that ma...',
      'Three habits that make a week easier',
      'a week easier',
    ],
    ['Three habits that…', 'Three habits that make a week', 'make a week'],
    ['Launch', 'Launching today', 'Launching today'],
    ['Same text', 'Same text', ''],
  ])('under "%s" says the rest of "%s"', (title, summary, line) => {
    expect(publishingBoardPreviewLine({ summary, title })).toBe(line);
  });
});
