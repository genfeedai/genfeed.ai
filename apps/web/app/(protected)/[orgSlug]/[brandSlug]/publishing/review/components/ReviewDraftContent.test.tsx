import { TurboRunItemStatus } from '@genfeedai/contracts';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ReviewDraftContentProps } from '@/props/publishing/review-queue.props';
import ReviewDraftContent from './ReviewDraftContent';
import '@testing-library/jest-dom/vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ brands: [], credentials: [] }),
}));

vi.mock('../useReviewDraftPost', () => ({
  useReviewDraftPost: () => undefined,
}));

vi.mock('./ReviewDraftDetails', () => ({ default: () => null }));

describe('ReviewDraftContent', () => {
  it('keeps the lines and placeholders of a plain text article', () => {
    const caption = 'Save clip-<shot_id>.png\n\nThen stop.';
    render(
      <ReviewDraftContent
        isActioning={false}
        isRewriting={false}
        onAssign={vi.fn()}
        onUnassign={vi.fn()}
        piece={
          {
            item: {
              caption,
              format: 'article',
              id: 'item-1',
              status: TurboRunItemStatus.COMPLETED,
            },
            kind: 'draft',
            run: { id: 'run-1' },
          } as unknown as ReviewDraftContentProps['piece']
        }
      />,
    );

    expect(
      screen.getByText(
        (_content, element) => element?.textContent === caption,
        {
          selector: 'p',
        },
      ),
    ).toBeInTheDocument();
  });
});
