import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import IllustrationActions from '@/components/modals/content/generate-illustration/IllustrationActions';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../tests/next-intl.stub'
  );

  return { useTranslations: translateFromCatalog };
});

vi.mock('@genfeedai/hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    href: (path: string) => `/demo/FUDNEWS${path}`,
  }),
}));

vi.mock('@/components/shell/use-available-rail-apps', () => ({
  useHasAppsBeyondDashboard: () => true,
  useIsAppAvailable: () => true,
  useIsHrefAvailable: () => () => true,
}));

describe('IllustrationActions', () => {
  it('scopes the Agent link to the current brand instead of bare /agent/new', () => {
    render(
      <IllustrationActions
        generatedImageId={null}
        generatedImageUrl={null}
        isGenerating={false}
        onClose={vi.fn()}
        onConfirmImage={vi.fn()}
        onTryAgain={vi.fn()}
      />,
    );

    expect(screen.getByRole('link', { name: /agent/i })).toHaveAttribute(
      'href',
      '/demo/FUDNEWS/agent/new',
    );
  });

  it('only offers Cancel before an image exists; generating lives in the prompt composer', () => {
    render(
      <IllustrationActions
        generatedImageId={null}
        generatedImageUrl={null}
        isGenerating={false}
        onClose={vi.fn()}
        onConfirmImage={vi.fn()}
        onTryAgain={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
    expect(
      screen.queryByRole('button', { name: 'Generate' }),
    ).not.toBeInTheDocument();
  });
});
