// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MediaTile from './MediaTile';

describe('MediaTile', () => {
  const onError = vi.fn((event: ErrorEvent) => event.preventDefault());

  beforeEach(() => {
    onError.mockClear();
    window.addEventListener('error', onError);
  });

  afterEach(() => {
    window.removeEventListener('error', onError);
  });

  it('opens from a press on the picture', () => {
    const onOpen = vi.fn();
    render(
      <MediaTile
        actions={<button type="button">Use</button>}
        onOpen={onOpen}
        testId="tile"
        title="Poster"
      >
        <span>picture</span>
      </MediaTile>,
    );

    fireEvent.click(screen.getByText('Use'));
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('picture'));
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it('is only its picture and title when it has one button of its own', () => {
    render(
      <MediaTile testId="tile" title="Poster">
        <button type="button">Send</button>
      </MediaTile>,
    );

    const tile = screen.getByTestId('tile');
    expect(tile.children).toHaveLength(2);
    fireEvent.click(tile);
    expect(onError).not.toHaveBeenCalled();
  });
});
