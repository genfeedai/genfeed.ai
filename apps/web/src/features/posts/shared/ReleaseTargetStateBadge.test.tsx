import '@testing-library/jest-dom/vitest';
import { CredentialPlatform, TargetExecutionState } from '@genfeedai/contracts';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ReleaseTargetStateBadge from '@/features/posts/shared/ReleaseTargetStateBadge';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});

describe('ReleaseTargetStateBadge', () => {
  it('reads Delivered for an Inbox receipt stored as published', () => {
    render(
      <ReleaseTargetStateBadge
        executionState={TargetExecutionState.PUBLISHED}
        isProviderDraft
        platform={CredentialPlatform.TIKTOK}
      />,
    );

    expect(screen.getByText('Delivered')).toBeInTheDocument();
    expect(screen.queryByText(/^published$/i)).not.toBeInTheDocument();
  });

  it.each([
    [CredentialPlatform.DEV_TO, 'Draft on Dev.to'],
    [undefined, 'Draft on provider'],
  ])(
    'reads as a draft, not published, for a draft held by %s',
    (platform, label) => {
      render(
        <ReleaseTargetStateBadge
          executionState={TargetExecutionState.PUBLISHED}
          isProviderDraft
          platform={platform}
        />,
      );

      expect(screen.getByText(label)).toBeInTheDocument();
      expect(screen.queryByText(/published/i)).not.toBeInTheDocument();
    },
  );

  it('reads Converting video instead of scheduled while the copy is made', () => {
    render(
      <ReleaseTargetStateBadge
        executionState={TargetExecutionState.SCHEDULED}
        isConvertingVideo
      />,
    );

    expect(screen.getByText('Converting video')).toBeInTheDocument();
    expect(screen.queryByText(/^scheduled$/i)).not.toBeInTheDocument();
  });

  it('reads as deleted, not published, for a post its network lost', () => {
    render(
      <ReleaseTargetStateBadge
        executionState={TargetExecutionState.PUBLISHED}
        platform={CredentialPlatform.INSTAGRAM}
        removedFromPlatformAt="2026-12-24T12:00:00.000Z"
      />,
    );

    expect(screen.getByText('Deleted')).toBeInTheDocument();
    expect(
      screen.getByText(/gone from Instagram on December 24, 2026/),
    ).toHaveClass('sr-only');
    expect(screen.queryByText(/published/i)).not.toBeInTheDocument();
  });

  it('keeps the execution-state label for a post that is live', () => {
    render(
      <ReleaseTargetStateBadge
        executionState={TargetExecutionState.PUBLISHED}
      />,
    );

    expect(screen.getByText(/published/i)).toBeInTheDocument();
    expect(screen.queryByText('Delivered')).not.toBeInTheDocument();
  });
});
