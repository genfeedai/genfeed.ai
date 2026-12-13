import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import GenerationPlaceholder from './GenerationPlaceholder';

afterEach(() => vi.useRealTimers());

describe('GenerationPlaceholder', () => {
  it('climbs an estimated percentage while the media is made', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-13T10:00:00Z'));
    render(
      <GenerationPlaceholder
        label="Creating image"
        startedAt={Date.now()}
        estimatedDurationMs={20_000}
        aspectRatio="16 / 9"
      />,
    );
    const bar = screen.getByRole('progressbar', { name: 'Creating image' });
    expect(bar).toHaveAttribute('aria-valuenow', '0');
    expect(bar.closest('[data-slot="generation-placeholder"]')).toHaveStyle({
      aspectRatio: '16 / 9',
    });
    expect(bar).toHaveTextContent('0%');

    act(() => vi.advanceTimersByTime(20_000));
    expect(bar).toHaveAttribute('aria-valuenow', '89');
    expect(bar).toHaveTextContent('89%');

    act(() => vi.advanceTimersByTime(10 * 60_000));
    expect(bar).toHaveAttribute('aria-valuenow', '99');
  });

  it('shows reported progress when it is ahead and never moves backwards', () => {
    const startedAt = new Date().toISOString();
    const { rerender } = render(
      <GenerationPlaceholder
        label="Creating video"
        startedAt={startedAt}
        estimatedDurationMs={120_000}
        progress={40}
      />,
    );
    const bar = screen.getByRole('progressbar');
    expect(bar).toHaveAttribute('aria-valuenow', '40');

    rerender(
      <GenerationPlaceholder
        label="Creating video"
        startedAt={startedAt}
        estimatedDurationMs={120_000}
        progress={10}
      />,
    );
    expect(bar).toHaveAttribute('aria-valuenow', '40');
  });

  it('keeps overlay controls outside the progressbar so they stay operable', () => {
    render(
      <GenerationPlaceholder label="Creating image">
        <button type="button">Cancel</button>
      </GenerationPlaceholder>,
    );
    const bar = screen.getByRole('progressbar');
    expect(bar).toHaveAttribute('aria-valuenow', '0');
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect(bar).not.toContainElement(cancel);
  });
});
