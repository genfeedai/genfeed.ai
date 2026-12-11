import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import CalendarRepublishDialog from './calendar-republish-dialog';
import '@testing-library/jest-dom/vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@ui/primitives/dialog', () => ({
  Dialog: ({ children, open }: { children: ReactNode; open: boolean }) =>
    open ? <div role="dialog">{children}</div> : null,
  DialogBody: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DialogContent: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DialogDescription: ({ children }: { children: ReactNode }) => (
    <p>{children}</p>
  ),
  DialogFooter: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DialogHeader: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DialogTitle: ({ children }: { children: ReactNode }) => <h2>{children}</h2>,
}));

vi.mock('@ui/primitives/alert', () => ({
  Alert: ({ children }: { children: ReactNode }) => (
    <div role="alert">{children}</div>
  ),
  AlertDescription: ({ children }: { children: ReactNode }) => (
    <p>{children}</p>
  ),
  AlertTitle: ({ children }: { children: ReactNode }) => (
    <strong>{children}</strong>
  ),
}));

describe('CalendarRepublishDialog', () => {
  it('confirms publishing without an independent calendar move', () => {
    const onCancel = vi.fn();
    const onChooseRepublish = vi.fn();

    render(
      <CalendarRepublishDialog
        isOpen
        onCancel={onCancel}
        onChooseRepublish={onChooseRepublish}
        pendingAction={null}
      />,
    );

    expect(
      screen.getByRole('heading', { name: 'Publish at the new time?' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The calendar follows each post’s publishing time.',
    );

    expect(
      screen.queryByRole('button', { name: 'Move card only' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getAllByRole('button').map((button) => button.textContent),
    ).toEqual(['Cancel', 'Publish again']);
    fireEvent.click(screen.getByRole('button', { name: 'Publish again' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onChooseRepublish).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('hides the choice while closed', () => {
    render(
      <CalendarRepublishDialog
        isOpen={false}
        onCancel={vi.fn()}
        onChooseRepublish={vi.fn()}
        pendingAction={null}
      />,
    );

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
