import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import RetiredModelAlert from './RetiredModelAlert';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

describe('RetiredModelAlert', () => {
  it('offers a new model with a button cased like every other', () => {
    const onPick = vi.fn();
    render(<RetiredModelAlert modelLabel="Old Video" onPick={onPick} />);

    expect(screen.getByText('Old Video was retired')).toBeInTheDocument();
    const pick = screen.getByRole('button', { name: 'Pick new model' });
    expect(pick).toHaveClass('normal-case');
    fireEvent.click(pick);
    expect(onPick).toHaveBeenCalledOnce();
  });

  it('only reports the retired model when nothing can be picked', () => {
    render(<RetiredModelAlert modelLabel="Old Video" />);

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
