import '@testing-library/jest-dom/vitest';
import { CredentialPlatform } from '@genfeedai/contracts';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import RemovedPostBadge from '@/features/posts/shared/RemovedPostBadge';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});

const EXPLANATION = /gone from Instagram on December 24, 2026/;

function renderBadge(platform?: CredentialPlatform) {
  const onCardClick = vi.fn();
  render(
    <div onClick={onCardClick}>
      <RemovedPostBadge
        platform={platform}
        removedAt="2026-12-24T12:00:00.000Z"
      />
    </div>,
  );
  return onCardClick;
}

describe('RemovedPostBadge', () => {
  it('explains itself on a tap, without opening the card, and closes on the next', async () => {
    const user = userEvent.setup();
    const onCardClick = renderBadge(CredentialPlatform.INSTAGRAM);
    const badge = screen.getByRole('button', { name: /^Deleted/ });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.pointer({ keys: '[TouchA]', target: badge });
    expect(
      within(screen.getByRole('dialog')).getByText(EXPLANATION),
    ).toBeInTheDocument();
    expect(onCardClick).not.toHaveBeenCalled();

    await user.pointer({ keys: '[TouchA]', target: badge });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('explains itself while the keyboard is on it', async () => {
    const user = userEvent.setup();
    renderBadge(CredentialPlatform.INSTAGRAM);

    await user.tab();
    expect(screen.getByRole('dialog')).toHaveTextContent(EXPLANATION);

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button')).toHaveFocus();
  });

  it('explains itself while the mouse is over it', async () => {
    const user = userEvent.setup();
    renderBadge(CredentialPlatform.INSTAGRAM);

    await user.hover(screen.getByRole('button'));
    expect(screen.getByRole('dialog')).toHaveTextContent(EXPLANATION);

    await user.unhover(screen.getByRole('button'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('is a plain label when the post is gone from different networks', () => {
    renderBadge();

    expect(screen.getByText('Deleted')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
