import { CredentialPlatform } from '@genfeedai/contracts';
import type { BrandDetailSocialMediaCardProps } from '@genfeedai/props/pages/brand-detail.props';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SettingsModalTrail } from '@/features/settings/modal/settings-modal-trail.context';
import BrandAccountsPanel from './BrandAccountsPanel';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});

// The manager itself is covered by its own test: here it opens one account.
vi.mock(
  '@/features/brands/components/sidebar/BrandDetailSocialMediaCard',
  async () => {
    const { useState } = await import('react');
    return {
      default: function Manager({
        brandId,
        connections,
        isConnectAccountModalOpen,
      }: BrandDetailSocialMediaCardProps) {
        const [open, setOpen] = useState<string | null>(null);
        return (
          <div>
            <SettingsModalTrail
              onBack={() => setOpen(null)}
              trail={open ? [{ label: open }] : []}
            />
            <p>{open ? `${brandId}: ${open}` : `${brandId}: table`}</p>
            {isConnectAccountModalOpen ? <p>connect page</p> : null}
            <button
              onClick={() => setOpen(connections[0]?.name ?? null)}
              type="button"
            >
              open account
            </button>
          </div>
        );
      },
    };
  },
);

const connection = {
  credentialId: 'credential-1',
  name: 'Genfeed',
  platform: CredentialPlatform.TWITTER,
};

describe('BrandAccountsPanel', () => {
  it('names the open account in its own breadcrumb and goes back to the table', () => {
    render(<BrandAccountsPanel brandId="brand-1" connections={[connection]} />);
    expect(screen.getByText('brand-1: table')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'open account' }));
    expect(screen.getByText('brand-1: Genfeed')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Accounts' }));
    expect(screen.getByText('brand-1: table')).toBeInTheDocument();
  });

  it('opens Connect account in place, and hides its button meanwhile', () => {
    render(<BrandAccountsPanel brandId="brand-1" connections={[]} />);

    fireEvent.click(screen.getByRole('button', { name: 'Connect account' }));

    expect(screen.getByText('connect page')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Connect account' }),
    ).toBeNull();
  });
});
