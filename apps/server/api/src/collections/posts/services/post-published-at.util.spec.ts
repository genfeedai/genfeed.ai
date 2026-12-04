import { withPublishedAtFromPublicationDate } from '@api/collections/posts/services/post-published-at.util';
import { TargetExecutionState } from '@genfeedai/contracts';

describe('withPublishedAtFromPublicationDate', () => {
  const publicationDate = new Date('2026-12-03T16:00:05.000Z');

  it('gives a comment marked published the time it was published', () => {
    expect(
      withPublishedAtFromPublicationDate({
        externalId: 'comment-1',
        publicationDate,
        targetExecutionState: TargetExecutionState.PUBLISHED,
      }),
    ).toMatchObject({ publishedAt: publicationDate });
  });

  it.each([
    [
      'a post that is not published',
      { targetExecutionState: TargetExecutionState.FAILED, publicationDate },
    ],
    [
      'a publish without a date',
      { targetExecutionState: TargetExecutionState.PUBLISHED },
    ],
  ])('leaves %s without a published time', (_name, dto) => {
    expect(withPublishedAtFromPublicationDate(dto)).not.toHaveProperty(
      'publishedAt',
    );
  });

  it('keeps a published time the caller already set', () => {
    const publishedAt = new Date('2026-12-03T16:00:01.000Z');

    expect(
      withPublishedAtFromPublicationDate({
        publicationDate,
        publishedAt,
        targetExecutionState: TargetExecutionState.PUBLISHED,
      }).publishedAt,
    ).toBe(publishedAt);
  });
});
