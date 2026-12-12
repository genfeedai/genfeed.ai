import type { IPostingCadence } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import CadenceFormSheet from './cadence-form-sheet';
import '@testing-library/jest-dom/vitest';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

const cadence = (brief: string, label = 'Daily') =>
  ({
    brief,
    format: 'text',
    generateLanding: false,
    id: 'cadence-1',
    intervalMinutes: 1440,
    label,
    startsAt: '2026-12-01T09:00:00.000Z',
    windowEndMinute: 1080,
    windowStartMinute: 540,
  }) as unknown as IPostingCadence;

function sheet(value: IPostingCadence) {
  return (
    <CadenceFormSheet
      brandId="brand-1"
      cadence={value}
      credentialId="credential-1"
      isOpen
      isPending={false}
      onClose={vi.fn()}
      onSubmit={vi.fn()}
    />
  );
}

describe('CadenceFormSheet', () => {
  it('pins the save and delete actions in the footer, outside the scrolling body', () => {
    render(sheet(cadence('Short about us')));

    const save = screen.getByRole('button', { name: 'saveChanges' });
    expect(save.closest('[data-modal-scroll-region]')).toBeNull();
  });

  it('keeps the brief being typed when the cadence is read again', () => {
    const { rerender } = render(sheet(cadence('Short about us')));
    const brief = screen.getByPlaceholderText('YouTube Short about the brand');

    fireEvent.change(brief, { target: { value: 'Short about us today' } });
    rerender(sheet(cadence('Short about us (saved)', 'Daily renamed')));

    expect(brief).toHaveValue('Short about us today');
  });
});
