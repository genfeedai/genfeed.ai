import '@testing-library/jest-dom/vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CopyButton } from './CopyButton';

/** What reached the clipboard, in order, and what the next write answers. */
const clipboard = vi.hoisted(() => ({
  isWritable: true,
  written: [] as Array<string | undefined>,
  options: [] as unknown[],
}));

vi.mock('@genfeedai/services/core/clipboard.service', () => ({
  ClipboardService: {
    getInstance: () => ({
      copyToClipboard: async (text?: string, options?: unknown) => {
        clipboard.written.push(text);
        clipboard.options.push(options);
        return clipboard.isWritable;
      },
    }),
  },
}));

async function click(name: string): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
}

describe('CopyButton', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    clipboard.isWritable = true;
    clipboard.written = [];
    clipboard.options = [];
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('copies the value, then names itself "Copied" until the label resets', async () => {
    const outcomes: string[] = [];
    render(
      <CopyButton
        label="Copy install command"
        onCopied={() => outcomes.push('copied')}
        value="bunx skills add genfeedai/skills"
      />,
    );

    await click('Copy install command');

    expect(clipboard.written).toEqual(['bunx skills add genfeedai/skills']);
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
    expect(outcomes).toEqual(['copied']);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    expect(
      screen.getByRole('button', { name: 'Copy install command' }),
    ).toBeInTheDocument();
  });

  it('reads a function value at click time', async () => {
    let current = 'first';
    render(<CopyButton label="Copy code" value={() => current} />);
    current = 'second';

    await click('Copy code');

    expect(clipboard.written).toEqual(['second']);
  });

  it('keeps its label and reports a failed write', async () => {
    clipboard.isWritable = false;
    const outcomes: string[] = [];
    render(
      <CopyButton
        label="Copy link"
        onCopied={() => outcomes.push('copied')}
        onCopyFailed={() => outcomes.push('failed')}
        value="x"
      />,
    );

    await click('Copy link');

    expect(
      screen.getByRole('button', { name: 'Copy link' }),
    ).toBeInTheDocument();
    expect(outcomes).toEqual(['failed']);
  });

  it('does not let the click reach a clickable parent', async () => {
    const rowClicks: string[] = [];
    render(
      <div onClick={() => rowClicks.push('row')}>
        <CopyButton label="Copy error" value="boom" />
      </div>,
    );

    await click('Copy error');

    expect(rowClicks).toEqual([]);
    expect(clipboard.written).toEqual(['boom']);
  });

  it('spells out its label beside the icon with showLabel', async () => {
    render(
      <CopyButton
        copiedLabel="Link copied"
        data-testid="copy-link"
        label="Copy link"
        showLabel
        value="x"
      />,
    );
    const button = screen.getByTestId('copy-link');

    expect(button).toHaveTextContent('Copy link');
    expect(button).not.toHaveAttribute('aria-label');

    await click('Copy link');

    expect(button).toHaveTextContent('Link copied');
  });

  it('swaps its icon on a page the browser has translated', async () => {
    render(
      <CopyButton
        data-testid="copy-link"
        label="Copy link"
        showLabel
        value="x"
      />,
    );
    const button = screen.getByTestId('copy-link');
    button.focus();
    // Browser translation moves the label's text node into a <font> element.
    const text = [...button.childNodes].find(
      (node) => node.nodeType === Node.TEXT_NODE,
    );
    const font = document.createElement('font');
    text?.replaceWith(font);
    if (text) font.append(text);

    await click('Copy link');
    expect(button.querySelector('.lucide-check')).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(button.querySelector('.lucide-copy')).toBeInTheDocument();
    expect(button.querySelector('.lucide-check')).not.toBeInTheDocument();
    expect(button).toHaveFocus();
  });

  it('takes an accessible name that says more than the visible label', async () => {
    render(
      <CopyButton
        ariaLabel="Copy the install command"
        label="Copy"
        showLabel
        value="x"
      />,
    );

    await click('Copy the install command');

    expect(screen.getByRole('button', { name: 'Copied' })).toHaveTextContent(
      'Copied',
    );
  });

  it('passes its toast options to the clipboard service', async () => {
    render(
      <>
        <CopyButton label="Copy quietly" value="a" />
        <CopyButton isSilent label="Copy silently" value="b" />
        <CopyButton
          errorMessage="Failed to copy link"
          label="Copy with toasts"
          successMessage="Link copied"
          value="c"
        />
      </>,
    );

    await click('Copy quietly');
    await click('Copy silently');
    await click('Copy with toasts');

    expect(clipboard.options).toEqual([
      undefined,
      { isSilent: true },
      { errorMessage: 'Failed to copy link', successMessage: 'Link copied' },
    ]);
  });

  it('does not copy while disabled', async () => {
    render(<CopyButton isDisabled label="Copy HTML" showLabel value="x" />);

    await click('Copy HTML');

    expect(screen.getByRole('button', { name: 'Copy HTML' })).toBeDisabled();
    expect(clipboard.written).toEqual([]);
  });

  it('drops the wrapper element with withWrapper={false}', () => {
    const { container } = render(
      <CopyButton label="Copy code" value="x" withWrapper={false} />,
    );

    expect(container.firstElementChild?.tagName).toBe('BUTTON');
  });
});
