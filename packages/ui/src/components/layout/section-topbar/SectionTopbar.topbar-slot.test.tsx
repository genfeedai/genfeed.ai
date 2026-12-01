import { act, fireEvent, render, screen } from '@testing-library/react';
import SearchField from '@ui/content/search-field/SearchField';
import SectionTopbar from '@ui/layout/section-topbar/SectionTopbar';
import { TOPBAR_REFRESH_STALE_AFTER_MS } from '@ui/layout/section-topbar/TopbarRefresh';
import { TopbarSlotContext } from '@ui/primitives/topbar-slot.context';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';

vi.mock('@genfeedai/contexts/ui/sidebar-navigation-context', () => ({
  useSidebarNavigation: () => ({ hasCanonicalBreadcrumb: true }),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@ui/tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

function renderInTopbar(children: ReactNode, slot: HTMLElement | null) {
  return render(
    <TopbarSlotContext.Provider value={{ element: slot }}>
      {children}
    </TopbarSlotContext.Provider>,
  );
}

describe('SectionTopbar in the top bar slot', () => {
  let slot: HTMLDivElement;

  beforeEach(() => {
    slot = document.createElement('div');
    document.body.append(slot);
  });

  afterEach(() => {
    slot.remove();
    vi.useRealTimers();
  });

  it('renders the controls in the top bar and paints no bar of its own', () => {
    const { container } = renderInTopbar(
      <SectionTopbar
        title="Posts"
        actions={<button type="button">New post</button>}
        overflow={<button type="button">More actions</button>}
      />,
      slot,
    );

    expect(slot).toContainElement(
      screen.getByRole('button', { name: 'New post' }),
    );
    expect(slot).toContainElement(
      screen.getByRole('button', { name: 'More actions' }),
    );
    expect(container).not.toContainElement(
      screen.getByRole('button', { name: 'New post' }),
    );
    expect(screen.getByRole('heading', { name: 'Posts' })).toHaveClass(
      'sr-only',
    );
  });

  it('renders no controls until the top bar slot has mounted', () => {
    renderInTopbar(
      <SectionTopbar
        title="Posts"
        actions={<button type="button">New post</button>}
      />,
      null,
    );

    expect(screen.queryByRole('button', { name: 'New post' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Posts' })).toBeInTheDocument();
  });

  it('opens the page search field from a Search icon', () => {
    renderInTopbar(
      <SectionTopbar
        title="Posts"
        leading={<SearchField ariaLabel="Search posts" onSearch={vi.fn()} />}
      />,
      slot,
    );

    expect(screen.queryByRole('textbox', { name: 'Search posts' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Search' }));

    expect(
      screen.getByRole('textbox', { name: 'Search posts' }),
    ).toBeInTheDocument();
  });

  it('keeps leading controls that are not a search in the bar', () => {
    renderInTopbar(
      <SectionTopbar
        title="Calendar"
        leading={<button type="button">Previous period</button>}
      />,
      slot,
    );

    expect(slot).toContainElement(
      screen.getByRole('button', { name: 'Previous period' }),
    );
    expect(screen.queryByRole('button', { name: 'Search' })).toBeNull();
  });

  it('shows Refresh only once the list may be stale, and hides it after a click', () => {
    vi.useFakeTimers();
    const onRefresh = vi.fn();
    renderInTopbar(
      <SectionTopbar
        title="Posts"
        refresh={
          <button type="button" onClick={onRefresh}>
            Refresh
          </button>
        }
      />,
      slot,
    );

    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();

    act(() => {
      vi.advanceTimersByTime(TOPBAR_REFRESH_STALE_AFTER_MS);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(onRefresh).toHaveBeenCalledTimes(1);

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();
  });
});
