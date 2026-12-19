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
});
