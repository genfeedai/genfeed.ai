import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import BrandGuidelinesEditor from './BrandGuidelinesEditor';

const mocks = vi.hoisted(() => ({ patch: vi.fn(), refresh: vi.fn() }));
const getService = vi.hoisted(() => async () => ({ patch: mocks.patch }));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => getService,
}));
vi.mock('@services/social/brands.service', () => ({
  BrandsService: { getInstance: vi.fn() },
}));
vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn() },
}));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

function renderEditor() {
  render(
    <BrandGuidelinesEditor
      brandId="brand-1"
      savedText='Brand tagline: "Paper boats that float"'
      onRefreshBrand={mocks.refresh}
    />,
  );
  return screen.getByRole('textbox', { name: 'Brand guidelines' });
}

describe('BrandGuidelinesEditor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.patch.mockResolvedValue({});
  });

  it('saves edited guidelines and reloads the brand', async () => {
    fireEvent.change(renderEditor(), {
      target: { value: 'Write for people who fold boats.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save guidelines' }));

    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
    expect(mocks.patch).toHaveBeenCalledWith('brand-1', {
      text: 'Write for people who fold boats.',
    });
  });

  it('clears the guidelines', async () => {
    fireEvent.change(renderEditor(), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save guidelines' }));

    await waitFor(() =>
      expect(mocks.patch).toHaveBeenCalledWith('brand-1', { text: '' }),
    );
  });
});
