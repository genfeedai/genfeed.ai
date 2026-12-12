import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import TikTokDeliveryDialog from './TikTokDeliveryDialog';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');

  return { useTranslations: translateFromCatalog };
});

describe('TikTokDeliveryDialog', () => {
  it('offers each delivery as one tile that carries its explanation', () => {
    const onChoose = vi.fn();
    render(
      <TikTokDeliveryDialog
        isOpen
        onChoose={onChoose}
        onOpenChange={vi.fn()}
      />,
    );

    const inbox = screen.getByRole('button', {
      name: /Deliver.*Send it to your TikTok Inbox/,
    });
    const direct = screen.getByRole('button', {
      name: /Publish.*Post it to your profile now/,
    });

    fireEvent.keyDown(inbox, { key: 'ArrowDown' });
    fireEvent.focus(direct);
    expect(onChoose).not.toHaveBeenCalled();

    fireEvent.click(inbox);
    expect(onChoose).toHaveBeenLastCalledWith('inbox');
    fireEvent.click(direct);
    expect(onChoose).toHaveBeenLastCalledWith('direct');
    expect(onChoose).toHaveBeenCalledTimes(2);
  });
});
