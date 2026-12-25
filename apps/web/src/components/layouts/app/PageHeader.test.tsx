import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import PageHeader from './PageHeader';

const noop = vi.fn();
const handlers = {
  onControlsElement: noop,
  onIconActionsElement: noop,
  onPrimaryElement: noop,
  onSecondaryElement: noop,
  onTitleElement: noop,
  onToolsElement: noop,
};

describe('PageHeader', () => {
  it('publishes its height on the panel so a pinned table header stops under it', () => {
    const height = vi
      .spyOn(HTMLElement.prototype, 'offsetHeight', 'get')
      .mockReturnValue(104);
    try {
      const { container, unmount } = render(
        <main>
          <PageHeader isPinned {...handlers} />
        </main>,
      );
      const panel = container.querySelector('main') as HTMLElement;

      expect(panel.style.getPropertyValue('--pinned-topbar-height')).toBe(
        '104px',
      );

      unmount();
      expect(panel.style.getPropertyValue('--pinned-topbar-height')).toBe('');
    } finally {
      height.mockRestore();
    }
  });

  it('publishes no height on phones, where it scrolls away with the page', () => {
    const { container } = render(
      <main>
        <PageHeader isPinned={false} {...handlers} />
      </main>,
    );
    const panel = container.querySelector('main') as HTMLElement;

    expect(panel.style.getPropertyValue('--pinned-topbar-height')).toBe('');
  });

  it('fades the page under the header only while the header is pinned', () => {
    const { queryByTestId, rerender } = render(
      <PageHeader isPinned {...handlers} />,
    );
    // Right below the header, and out of the way of clicks.
    expect(queryByTestId('page-header-fade')).toHaveClass(
      'sticky',
      'top-[var(--pinned-topbar-height,0px)]',
      'pointer-events-none',
    );

    rerender(<PageHeader isPinned={false} {...handlers} />);
    expect(queryByTestId('page-header-fade')).toBeNull();
  });

  it('lets every button take the first free place on a phone', () => {
    const { getByTestId } = render(
      <PageHeader isPinned={false} {...handlers} />,
    );

    // The groups dissolve, so one full group no longer pushes the rest down.
    for (const group of ['actions', 'icon-actions', 'secondary']) {
      expect(getByTestId(`page-header-${group}`)).toHaveClass(
        '@max-[640px]:contents',
      );
    }
    // The main button stays on the title's row, before the date range.
    expect(getByTestId('page-header-primary')).toHaveClass(
      '@max-[640px]:order-1',
    );
    expect(getByTestId('page-header-controls')).toHaveClass(
      '@max-[640px]:order-3',
    );
    // The title gives way to the buttons without breaking a word.
    expect(getByTestId('page-header-title-slot')).toHaveClass(
      '@max-[640px]:min-w-min',
    );
  });
});
