import { AssetScope } from '@genfeedai/contracts';
import type { IBrand } from '@genfeedai/contracts/interfaces';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import BrandDetailOverview from '@/features/brands/components/overview/BrandDetailOverview';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});

const brand = {
  description: 'Content for ambitious teams',
  label: 'Acme',
  logoUrl: 'https://example.test/logo.png',
  scope: AssetScope.BRAND,
  slug: 'acme',
} as IBrand;

function renderOverview({
  onUpdateBrand = vi.fn(),
}: {
  onUpdateBrand?: (
    field: 'label' | 'description',
    value: string,
  ) => Promise<void>;
} = {}) {
  return render(
    <BrandDetailOverview
      brand={brand}
      isGeneratingLogo={false}
      onGenerateLogo={vi.fn()}
      onUpdateBrand={onUpdateBrand}
      onUploadLogo={vi.fn()}
    />,
  );
}

describe('BrandDetailOverview', () => {
  it('renders the brand identity with a read-only handle', () => {
    renderOverview();

    expect(
      screen.getByRole('button', { name: 'Edit brand name' }),
    ).toHaveTextContent('Acme');
    expect(screen.getByText('@acme')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Edit brand description' }),
    ).toHaveTextContent('Content for ambitious teams');
  });

  it('reverts the name when the save is rejected', async () => {
    const user = userEvent.setup();
    const onUpdateBrand = vi.fn().mockRejectedValue(new Error('taken'));
    renderOverview({ onUpdateBrand });

    await user.click(screen.getByRole('button', { name: 'Edit brand name' }));
    const editor = screen.getByRole('textbox', { name: 'Edit brand name' });
    await user.clear(editor);
    await user.type(editor, 'taken');
    await user.keyboard('{Enter}');

    expect(
      await screen.findByRole('button', { name: 'Edit brand name' }),
    ).toHaveTextContent('Acme');
  });

  it('saves an edited brand name', async () => {
    const user = userEvent.setup();
    const onUpdateBrand = vi.fn().mockResolvedValue(undefined);
    renderOverview({ onUpdateBrand });

    await user.click(screen.getByRole('button', { name: 'Edit brand name' }));
    const editor = screen.getByRole('textbox', { name: 'Edit brand name' });
    await user.clear(editor);
    await user.type(editor, 'Acme Labs');
    await user.keyboard('{Enter}');

    await waitFor(() =>
      expect(onUpdateBrand).toHaveBeenCalledWith('label', 'Acme Labs'),
    );
  });

  it('shows the description placeholder when no description exists', () => {
    render(
      <BrandDetailOverview
        brand={{ ...brand, description: '' }}
        isGeneratingLogo={false}
        onGenerateLogo={vi.fn()}
        onUpdateBrand={vi.fn()}
        onUploadLogo={vi.fn()}
      />,
    );

    expect(
      screen.getByRole('button', { name: 'Edit brand description' }),
    ).toHaveTextContent('Add a description');
  });
});
