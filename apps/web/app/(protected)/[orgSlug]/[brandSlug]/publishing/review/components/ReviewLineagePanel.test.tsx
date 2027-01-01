import { ContentFormat, TurboRunItemStatus } from '@genfeedai/contracts';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ReviewPanelItem } from '@/props/publishing/review-panel-item.props';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../../../tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => path }),
}));

vi.mock('@/components/shell/use-available-rail-apps', () => ({
  useIsAppAvailable: () => true,
}));

import ReviewLineagePanel from './ReviewLineagePanel';

const item: ReviewPanelItem = {
  turboRunId: 'run-1',
  createdAt: '2026-03-10T10:00:00.000Z',
  format: ContentFormat.IMAGE,
  id: 'item-1',
  opportunityTopic: 'Coffee prices fall',
  status: TurboRunItemStatus.COMPLETED,
};

describe('ReviewLineagePanel', () => {
  it('links the news story a draft came from', () => {
    render(
      <ReviewLineagePanel
        item={{ ...item, opportunitySourceUrl: 'https://example.com/coffee' }}
      />,
    );

    expect(
      screen.getByRole('link', { name: 'Open source story' }),
    ).toHaveAttribute('href', 'https://example.com/coffee');
  });

  it('keeps the links apart in one row of their own', () => {
    render(
      <ReviewLineagePanel
        item={{ ...item, postId: 'post-1', workflowExecutionId: 'execution-1' }}
      />,
    );

    const links = screen.getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual([
      'Open workflow run',
      'Open draft',
    ]);
    expect(links[0]?.parentElement).toBe(links[1]?.parentElement);
    expect(links[0]?.parentElement).toHaveClass('flex', 'gap-x-4');
  });

  it('shows nothing when nothing was recorded', () => {
    const { container } = render(
      <ReviewLineagePanel item={{ ...item, opportunityTopic: undefined }} />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it('shows no story link when none was recorded', () => {
    render(<ReviewLineagePanel item={item} />);

    expect(
      screen.queryByRole('link', { name: 'Open source story' }),
    ).not.toBeInTheDocument();
  });
});
