import '@testing-library/jest-dom/vitest';
import { CredentialPlatform } from '@genfeedai/contracts';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import UnreachablePostBadge from '@/features/posts/shared/UnreachablePostBadge';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

function setup(onAnswer = vi.fn().mockResolvedValue(true)) {
  render(
    <UnreachablePostBadge
      onAnswer={onAnswer}
      platform={CredentialPlatform.TIKTOK}
      url="https://www.tiktok.com/@brand/video/1"
    />,
  );
  return { onAnswer, user: userEvent.setup() };
}

describe('UnreachablePostBadge', () => {
  it.each([
    ["It's deleted", false],
    ["It's still live", true],
  ])('stores "%s" and closes', async (name, isLive) => {
    const { onAnswer, user } = setup();

    await user.click(screen.getByRole('button', { name: "Can't check" }));
    await user.click(screen.getByRole('button', { name }));

    expect(onAnswer).toHaveBeenCalledWith(isLive);
    await waitFor(() =>
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument(),
    );
  });

  it('stays open when the answer was not stored', async () => {
    const { user } = setup(vi.fn().mockResolvedValue(false));

    await user.click(screen.getByRole('button', { name: "Can't check" }));
    await user.click(screen.getByRole('button', { name: "It's deleted" }));

    expect(
      screen.getByRole('button', { name: "It's deleted" }),
    ).toBeEnabled();
  });

  it('links to the post, so the owner can look first', async () => {
    const { user } = setup();

    await user.click(screen.getByRole('button', { name: "Can't check" }));

    expect(screen.getByRole('link', { name: 'Open on TikTok' })).toHaveAttribute(
      'href',
      'https://www.tiktok.com/@brand/video/1',
    );
  });

  it('is a plain badge where the question cannot be answered', () => {
    render(<UnreachablePostBadge />);

    expect(screen.getByText("Can't check")).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
