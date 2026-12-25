import '@testing-library/jest-dom/vitest';
import { CredentialPlatform } from '@genfeedai/contracts';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import PublishingContentStatus from '@/features/posts/library/publishing-content-status';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock(
  '@/features/posts/hooks/use-publishing-content-time/use-publishing-content-time',
  () => ({ usePublishingContentTime: () => null }),
);

describe('PublishingContentStatus', () => {
  it.each([
    [CredentialPlatform.TIKTOK, 'Delivered'],
    [CredentialPlatform.DEV_TO, 'Draft on Dev.to'],
  ])(
    'shows the %s draft label instead of the stored status',
    (platform, label) => {
      render(
        <PublishingContentStatus
          isProviderDraft
          platform={platform}
          status="published"
        />,
      );

      expect(screen.getByText(label)).toBeInTheDocument();
      expect(screen.queryByText('Published')).not.toBeInTheDocument();
    },
  );

  it.each([
    [CredentialPlatform.INSTAGRAM, 'Removed on Instagram'],
    [undefined, 'Removed on all channels'],
  ])('shows a post gone from %s as removed', (platform, label) => {
    render(
      <PublishingContentStatus
        isRemovedFromPlatform
        platform={platform}
        status="published"
      />,
    );

    expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.queryByText('Published')).not.toBeInTheDocument();
  });

  it('shows the status for a post that is live', () => {
    render(<PublishingContentStatus status="published" />);

    expect(screen.getByText('Published')).toBeInTheDocument();
  });
});
