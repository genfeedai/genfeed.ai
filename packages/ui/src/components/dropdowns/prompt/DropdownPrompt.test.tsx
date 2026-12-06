import '@testing-library/jest-dom/vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DropdownPrompt from '@ui/dropdowns/prompt/DropdownPrompt';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const copyToClipboard = vi.fn();

vi.mock('@genfeedai/services/core/clipboard.service', () => ({
  ClipboardService: {
    getInstance: () => ({
      copyToClipboard,
    }),
  },
}));

describe('DropdownPrompt', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders nothing when promptText is not provided', () => {
    const { container } = render(<DropdownPrompt promptText={undefined} />);
    expect(container.firstChild).toBeNull();
  });

  it('disables trigger when isDisabled is true', () => {
    render(<DropdownPrompt promptText="test prompt" isDisabled />);
    expect(screen.getByRole('button', { name: 'View prompt' })).toBeDisabled();
  });

  it('opens the prompt popover, preserves casing, copies, and closes on Escape', async () => {
    const user = userEvent.setup();
    const onCopy = vi.fn();
    const onReprompt = vi.fn();

    render(
      <DropdownPrompt
        promptText="cinematic shot at dusk"
        onCopy={onCopy}
        onReprompt={onReprompt}
      />,
    );

    const trigger = screen.getByRole('button', { name: 'View prompt' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    await user.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');

    const promptButton = await screen.findByRole('button', {
      name: 'cinematic shot at dusk',
    });
    expect(promptButton).toHaveClass('normal-case');

    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByText('cinematic shot at dusk')).toBeNull(),
    );
    expect(trigger).toHaveFocus();

    await user.click(trigger);
    await user.click(
      await screen.findByRole('button', { name: 'Copy prompt' }),
    );
    expect(copyToClipboard).toHaveBeenCalledWith('cinematic shot at dusk');
    expect(onCopy).toHaveBeenCalledWith('cinematic shot at dusk');

    await user.click(trigger);
    await user.click(await screen.findByRole('button', { name: 'Regenerate' }));
    expect(onReprompt).toHaveBeenCalledTimes(1);
  });
});
