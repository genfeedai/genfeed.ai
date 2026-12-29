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
          <PageHeader isCovered={false} isPinned {...handlers} />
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
        <PageHeader isCovered={false} isPinned={false} {...handlers} />
      </main>,
    );
    const panel = container.querySelector('main') as HTMLElement;

    expect(panel.style.getPropertyValue('--pinned-topbar-height')).toBe('');
  });

  it('lets every button take the first free place on a phone', () => {
    const { getByTestId } = render(
      <PageHeader isCovered={false} isPinned={false} {...handlers} />,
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

  it('takes no focus while the full-width side panel covers it', () => {
    const { getByTestId, rerender } = render(
      <PageHeader isCovered isPinned={false} {...handlers} />,
    );
    const title = getByTestId('page-header-title-slot');
    expect(title.closest('[inert]')).not.toBeNull();

    rerender(<PageHeader isCovered={false} isPinned={false} {...handlers} />);
    expect(title.closest('[inert]')).toBeNull();
  });
});
