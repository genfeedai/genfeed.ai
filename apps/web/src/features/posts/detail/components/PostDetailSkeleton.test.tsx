import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import PostDetailSkeleton from './PostDetailSkeleton';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@/../tests/next-intl.stub');
  return {
    useTranslations: (namespace: string) => translateFromCatalog(namespace),
  };
});

describe('PostDetailSkeleton', () => {
  it('announces itself as a busy region and carries no visible copy', () => {
    render(<PostDetailSkeleton />);

    const region = screen.getByTestId('post-detail-skeleton');
    expect(region).toHaveAttribute('aria-label', 'Loading post');
    expect(region).toHaveTextContent('');
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  });

  it('draws the composer card: account row, text lines, media and actions', () => {
    const { container } = render(<PostDetailSkeleton />);

    expect(
      container.querySelectorAll('[data-slot="skeleton"]').length,
    ).toBeGreaterThanOrEqual(8);
  });
});
