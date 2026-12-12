import { CredentialPlatform } from '@genfeedai/contracts';
import type { PlatformSubmissionStatus } from '@genfeedai/contracts/interfaces/modals/platform-submission-status.interface';
import { render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { Dialog } from '@ui/primitives/dialog';
import type { PropsWithChildren } from 'react';
import { describe, expect, it, vi } from 'vitest';
import ModalPostBatchResultsView from './ModalPostBatchResultsView';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

function status(
  overrides: Partial<PlatformSubmissionStatus>,
): PlatformSubmissionStatus {
  return {
    credentialId: 'c1',
    handle: 'genfeedai',
    platform: CredentialPlatform.INSTAGRAM,
    status: 'completed',
    ...overrides,
  };
}

// The summary is the dialog's description, so the view renders inside a Dialog.
function DialogWrapper({ children }: PropsWithChildren) {
  return <Dialog open>{children}</Dialog>;
}

describe('ModalPostBatchResultsView', () => {
  it('shows each platform with its state while submissions are running', () => {
    render(
      <ModalPostBatchResultsView
        onClose={vi.fn()}
        platformStatuses={[
          status({ credentialId: 'a' }),
          status({
            credentialId: 'b',
            error: 'Video is too long.',
            platform: CredentialPlatform.TIKTOK,
            status: 'failed',
          }),
          status({
            credentialId: 'c',
            platform: CredentialPlatform.YOUTUBE,
            status: 'submitting',
          }),
        ]}
      />,
      { wrapper: DialogWrapper },
    );

    expect(
      screen.getByText('1 of 3 platforms scheduled (in progress…)'),
    ).toBeInTheDocument();
    const rows = screen.getAllByRole('listitem');
    expect(within(rows[0]).getByText('Scheduled')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Failed')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Video is too long.')).toBeInTheDocument();
    expect(within(rows[2]).getByText('Submitting')).toBeInTheDocument();
    expect(screen.queryByText('All posts have been created')).toBeNull();
  });

  it('confirms once every submission has finished', () => {
    render(
      <ModalPostBatchResultsView
        onClose={vi.fn()}
        platformStatuses={[status({ credentialId: 'a' })]}
      />,
      { wrapper: DialogWrapper },
    );

    expect(screen.getByText('All posts have been created')).toBeInTheDocument();
    expect(
      screen.getByText(/1 post waiting to be processed/),
    ).toBeInTheDocument();
  });
});
