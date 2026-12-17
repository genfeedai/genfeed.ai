import type { ModalProps } from '@genfeedai/props/modals/modal.props';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import ModalPostTranslate from '@/components/modals/content/translate/ModalPostTranslate';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../tests/next-intl.stub'
  );

  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});

vi.mock('@ui/modals/modal/Modal', () => ({
  __esModule: true,
  default: ({ children, title }: ModalProps) => (
    <div>
      <div>{title}</div>
      {children}
    </div>
  ),
}));

vi.mock('@/hooks/ui/use-modal-auto-open/use-modal-auto-open', () => ({
  __esModule: true,
  useModalAutoOpen: () => undefined,
}));

describe('ModalPostTranslate', () => {
  const onClose = vi.fn();
  const onSubmit = vi.fn();
  const source = { id: 'post-1', label: 'Launch recap', language: 'en' };

  beforeEach(() => {
    onClose.mockReset();
    onSubmit.mockReset().mockResolvedValue(undefined);
  });

  it('does not offer the language the post is already in', () => {
    render(<ModalPostTranslate onSubmit={onSubmit} source={source} />);

    expect(screen.getByRole('checkbox', { name: 'French' })).toBeVisible();
    expect(screen.queryByRole('checkbox', { name: 'English' })).toBeNull();
  });

  it('submits only the languages still picked, then closes', async () => {
    render(
      <ModalPostTranslate
        onClose={onClose}
        onSubmit={onSubmit}
        source={source}
      />,
    );
    expect(screen.getByRole('button', { name: /create/i })).toBeDisabled();

    fireEvent.click(screen.getByRole('checkbox', { name: 'French' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'German' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Spanish' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'German' }));
    fireEvent.click(screen.getByRole('button', { name: /create/i }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSubmit).toHaveBeenCalledWith(['fr', 'es']);
  });

  it('stays open with the picked languages when the translation fails', async () => {
    onSubmit.mockRejectedValue(new Error('no credits'));
    render(
      <ModalPostTranslate
        onClose={onClose}
        onSubmit={onSubmit}
        source={source}
      />,
    );
    fireEvent.click(screen.getByRole('checkbox', { name: 'French' }));
    fireEvent.click(screen.getByRole('button', { name: /create/i }));

    await waitFor(() =>
      expect(screen.getByRole('button', { name: /create/i })).toBeEnabled(),
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('checkbox', { name: 'French' })).toBeChecked();
  });
});
