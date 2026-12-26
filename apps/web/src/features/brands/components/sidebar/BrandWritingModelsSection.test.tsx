import { resolveWritingChoiceModelKey } from '@genfeedai/contracts/constants';
import type { BrandDetailDefaultModelsCardProps } from '@props/pages/brand-detail.props';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { type ReactNode, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import BrandWritingModelsSection from '@/features/brands/components/sidebar/BrandWritingModelsSection';

const mocks = vi.hoisted(() => ({
  notifyError: vi.fn(),
  patch: vi.fn(),
  textOptions: [] as { label: string; value: string }[],
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({ patch: mocks.patch }),
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({ error: mocks.notifyError }),
  },
}));

vi.mock('@/features/models/hooks/useEnabledTextModelOptions', () => ({
  useEnabledTextModelOptions: () => mocks.textOptions,
  useWritingModelValue: () => (savedKey: string) => savedKey,
}));

vi.mock('@/hooks/data/organization/use-organization/use-organization', () => ({
  useOrganization: () => ({ settings: { enabledModelIds: [] } }),
}));

vi.mock('@ui/primitives/select', () => ({
  Select: ({
    children,
    disabled,
    onValueChange,
    value,
  }: {
    children: ReactNode;
    disabled?: boolean;
    onValueChange: (value: string) => void;
    value: string;
  }) => (
    <select
      disabled={disabled}
      value={value}
      onChange={(event) => onValueChange(event.target.value)}
    >
      {children}
    </select>
  ),
  SelectContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectGroup: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectItem: ({ children, value }: { children: ReactNode; value: string }) => (
    <option value={value}>{children}</option>
  ),
  SelectLabel: () => null,
  SelectSeparator: () => null,
  SelectTrigger: () => null,
  SelectValue: () => null,
}));

type Brand = BrandDetailDefaultModelsCardProps['brand'];

let savedBrand: Brand;

/** Renders the section over a brand that keeps what the service saved. */
function SavedBrandSection() {
  const [brand, setBrand] = useState(savedBrand);
  return (
    <BrandWritingModelsSection
      brand={brand}
      onRefreshBrand={() => setBrand(savedBrand)}
    />
  );
}

function pick(index: number, value: string) {
  fireEvent.change(screen.getAllByRole('combobox')[index], {
    target: { value },
  });
}

describe('BrandWritingModelsSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.textOptions = [
      { label: 'Neon', value: 'vendor/neon' },
      { label: 'Astra', value: 'vendor/astra' },
    ];
    savedBrand = {
      defaultCopywritingModel: 'vendor/neon',
      id: 'brand-1',
    } as Brand;
    mocks.patch.mockImplementation(async (id: string, data: Partial<Brand>) => {
      if (id === savedBrand.id) {
        savedBrand = { ...savedBrand, ...data } as Brand;
      }
    });
  });

  it('shows the saved model, and inherit when the brand saved none', () => {
    render(<SavedBrandSection />);

    const [copywriting, rewriting] = screen.getAllByRole('combobox');
    expect(copywriting).toHaveValue('vendor/neon');
    expect(rewriting).toHaveValue('inherit');
  });

  it('saves the model picked for edits without touching copywriting', async () => {
    render(<SavedBrandSection />);

    pick(1, 'vendor/astra');

    await waitFor(() =>
      expect(screen.getAllByRole('combobox')[1]).toHaveValue('vendor/astra'),
    );
    expect(savedBrand).toEqual({
      defaultCopywritingModel: 'vendor/neon',
      defaultRewritingModel: 'vendor/astra',
      id: 'brand-1',
    });
  });

  it('saves a writing result instead of the model behind it', async () => {
    mocks.textOptions = [
      { label: 'Neon', value: resolveWritingChoiceModelKey('draft') ?? '' },
    ];
    render(<SavedBrandSection />);

    pick(0, 'choice:draft');

    await waitFor(() =>
      expect(savedBrand.defaultCopywritingModel).toBe('choice:draft'),
    );
    expect(screen.getAllByRole('combobox')[0]).toHaveValue('choice:draft');
  });

  it('clears the brand model when inherit is picked', async () => {
    render(<SavedBrandSection />);

    pick(0, 'inherit');

    await waitFor(() =>
      expect(screen.getAllByRole('combobox')[0]).toHaveValue('inherit'),
    );
    expect(savedBrand.defaultCopywritingModel).toBeNull();
  });

  it('keeps the saved model and says so when saving fails', async () => {
    mocks.patch.mockRejectedValue(new Error('refused'));
    render(<SavedBrandSection />);

    pick(0, 'vendor/astra');

    await waitFor(() =>
      expect(mocks.notifyError).toHaveBeenCalledWith(
        'Could not save the model',
      ),
    );
    expect(screen.getAllByRole('combobox')[0]).toHaveValue('vendor/neon');
  });
});
