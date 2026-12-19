import { render, screen, waitFor, within } from '@testing-library/react';
import Container from '@ui/layout/container/Container';
import { PageHeaderSlotContext } from '@ui/primitives/page-header-slot.context';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';

/**
 * Container logs through the deferred logger, which loads on first use. Let
 * any import it started finish, plus a macrotask for the log call itself,
 * before asserting that nothing was logged.
 */
async function settleDeferredLogging(): Promise<void> {
  await vi.dynamicImportSettled();
  await new Promise((resolve) => setImmediate(resolve));
}

const navigationState = vi.hoisted(() => ({
  hasCanonicalBreadcrumb: false,
}));

vi.mock('@genfeedai/contexts/ui/sidebar-navigation-context', () => ({
  useSidebarNavigation: () => navigationState,
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../../apps/web/tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});

describe('Container', () => {
  beforeEach(() => {
    navigationState.hasCanonicalBreadcrumb = false;
  });

  it('lets the outer container own page padding and width across nested layouts', () => {
    render(
      <Container>
        <Container fullWidth={false}>
          <Container>
            <span>Nested content</span>
          </Container>
        </Container>
      </Container>,
    );
    const containers = screen.getAllByTestId('container');
    expect(containers[0]).toHaveClass('sm:py-6');
    for (const nested of containers.slice(1)) {
      expect(nested).toHaveAttribute('data-nested', 'true');
      expect(nested).not.toHaveClass('sm:py-6', 'max-w-[1280px]');
      expect(nested.lastElementChild).not.toHaveClass('sm:px-6');
    }
  });

  it('keeps nested tools and tabs without adding another padded toolbar', () => {
    navigationState.hasCanonicalBreadcrumb = true;
    render(
      <Container>
        <Container
          label="Details"
          right={<button type="button">Refresh details</button>}
          tabs={[
            { id: 'recent', label: 'Recent' },
            { id: 'all', label: 'All' },
          ]}
        >
          Detail content
        </Container>
      </Container>,
    );
    expect(
      screen.getByRole('button', { name: 'Refresh details' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Recent' })).toBeInTheDocument();
    expect(screen.queryByTestId('section-topbar')).not.toBeInTheDocument();
    expect(
      screen.getAllByTestId('container')[1].lastElementChild,
    ).not.toHaveClass('sm:py-6');
  });

  it("sends a nested section's Refresh to the page header's icon buttons, with no row of its own", () => {
    const icons = document.createElement('div');
    const slot = document.createElement('div');
    document.body.append(icons, slot);
    render(
      <PageHeaderSlotContext.Provider
        value={{
          controlsElement: slot,
          iconActionsElement: icons,
          primaryElement: slot,
          secondaryElement: slot,
          titleElement: slot,
          toolsElement: slot,
        }}
      >
        <Container label="Agent settings">
          <Container refresh={<button type="button">Reload</button>}>
            Receipts
          </Container>
        </Container>
      </PageHeaderSlotContext.Provider>,
    );

    expect(
      within(icons).getByRole('button', { name: 'Reload' }),
    ).toBeInTheDocument();
    const nested = screen.getAllByTestId('container')[1];
    expect(within(nested).queryByRole('button')).toBeNull();
    expect(within(nested).queryByRole('heading')).toBeNull();
    icons.remove();
    slot.remove();
  });

  it('renders children', () => {
    render(<Container>content</Container>);
    expect(screen.getByText('content')).toBeInTheDocument();
  });

  it('shows a visible title when breadcrumb does not own identity', () => {
    render(<Container label="Models">content</Container>);
    expect(screen.getByRole('heading', { name: 'Models' })).toBeVisible();
  });

  it('suppresses the visible title when a canonical breadcrumb is present', () => {
    navigationState.hasCanonicalBreadcrumb = true;

    render(<Container label="Models">content</Container>);

    expect(screen.getByRole('heading', { name: 'Models' })).toHaveClass(
      'sr-only',
    );
  });

  it('places leading search on the left of the module bar, before actions', () => {
    navigationState.hasCanonicalBreadcrumb = true;

    render(
      <Container
        label="Runs"
        titleVisibility="sr-only"
        leading={<input placeholder="Search runs" />}
        right={<button type="button">Refresh</button>}
      >
        content
      </Container>,
    );

    const bar = screen.getByTestId('section-topbar');
    const search = screen.getByPlaceholderText('Search runs');
    const refresh = screen.getByRole('button', { name: 'Refresh' });

    expect(bar).toContainElement(search);
    expect(screen.getByTestId('section-topbar-leading')).toContainElement(
      search,
    );
    expect(screen.getByTestId('section-topbar-actions')).toContainElement(
      refresh,
    );
    expect(
      search.compareDocumentPosition(refresh) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
  });

  it('pins the module bar and keeps a footer row inside it', () => {
    navigationState.hasCanonicalBreadcrumb = true;

    render(
      <Container
        isTopbarPinned
        label="Library"
        leading={<span>Search</span>}
        right={<span>Newest first</span>}
        titleVisibility="sr-only"
        topbarFooter={<span>3 selected</span>}
      >
        content
      </Container>,
    );

    const pinned = screen.getByTestId('pinned-section-topbar');
    expect(pinned.className).toContain('sticky');
    expect(pinned).toContainElement(screen.getByTestId('section-topbar'));
    expect(pinned).toContainElement(screen.getByText('3 selected'));
  });

  it.each([
    { barHeight: 48, published: '48px' },
    // The page header above owns the offset when this bar has nothing in it.
    { barHeight: 0, published: '' },
  ])(
    'publishes "$published" for a $barHeight px pinned bar',
    ({ barHeight, published }) => {
      const offsetHeight = vi
        .spyOn(HTMLElement.prototype, 'offsetHeight', 'get')
        .mockReturnValue(barHeight);

      try {
        render(
          <Container
            isTopbarPinned
            label="Library"
            leading={<span>Search</span>}
          >
            content
          </Container>,
        );

        expect(
          screen
            .getByTestId('container')
            .style.getPropertyValue('--pinned-topbar-height'),
        ).toBe(published);
      } finally {
        offsetHeight.mockRestore();
      }
    },
  );

  it('places Refresh before the filters in the right cluster', () => {
    navigationState.hasCanonicalBreadcrumb = true;

    render(
      <Container
        label="Activities"
        titleVisibility="sr-only"
        right={<button type="button">Filter</button>}
        refresh={<button type="button">Refresh</button>}
      >
        content
      </Container>,
    );

    const actions = screen.getByTestId('section-topbar-actions');
    const refresh = screen.getByRole('button', { name: 'Refresh' });
    const headerActions = screen.getByTestId('container-header-actions');
    expect(
      refresh.compareDocumentPosition(
        screen.getByRole('button', { name: 'Filter' }),
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    expect(actions).toHaveClass('justify-end');
    expect(screen.getByTestId('section-topbar-icon-actions')).toContainElement(
      refresh,
    );
    expect(headerActions).toContainElement(
      screen.getByRole('button', { name: 'Filter' }),
    );
    expect(headerActions.className).not.toMatch(/\bflex-1\b/);
  });

  it('pins breadcrumb-only actions to the right via SectionTopbar module chrome', () => {
    navigationState.hasCanonicalBreadcrumb = true;

    render(
      <Container
        label="Brands"
        titleVisibility="sr-only"
        right={<button type="button">Add Brand</button>}
      >
        content
      </Container>,
    );

    const action = screen.getByRole('button', { name: 'Add Brand' });
    expect(screen.getByTestId('section-topbar')).toContainElement(action);
    expect(screen.getByTestId('section-topbar-actions')).toContainElement(
      action,
    );
    expect(screen.getByTestId('container')).toHaveAttribute(
      'data-module-chrome',
      'section-topbar',
    );
  });

  it('uses SectionTopbar for header tabs + actions (local nav contract)', () => {
    navigationState.hasCanonicalBreadcrumb = true;

    render(
      <Container
        label="Inbox"
        titleVisibility="sr-only"
        headerTabs={{
          activeTab: 'overview',
          items: [
            { href: '/test', id: 'overview', label: 'Overview' },
            { href: '/test/details', id: 'details', label: 'Details' },
          ],
        }}
        right={<button type="button">Refresh</button>}
      >
        content
      </Container>,
    );

    const overview = screen.getByRole('link', { name: 'Overview' });
    const refresh = screen.getByRole('button', { name: 'Refresh' });
    const topbar = screen.getByTestId('section-topbar');

    expect(topbar).toContainElement(overview);
    expect(topbar).toContainElement(refresh);
    expect(screen.getByTestId('section-topbar-tabs')).toContainElement(
      overview,
    );
    expect(screen.getByTestId('section-topbar-actions')).toContainElement(
      refresh,
    );
    // Full-bleed module bar, not padded orphan chrome.
    expect(topbar).toHaveClass('border-b', 'border-border');
  });

  it('uses SectionTopbar when title is visible and tabs + actions share the row', () => {
    render(
      <Container
        label="Models"
        headerTabs={{
          activeTab: 'overview',
          items: [
            { href: '/test', id: 'overview', label: 'Overview' },
            { href: '/test/details', id: 'details', label: 'Details' },
          ],
        }}
        right={<button type="button">Refresh</button>}
      >
        content
      </Container>,
    );

    const topbar = screen.getByTestId('section-topbar');
    expect(topbar).toContainElement(
      screen.getByRole('heading', { name: 'Models' }),
    );
    expect(topbar).toContainElement(
      screen.getByRole('link', { name: 'Overview' }),
    );
    expect(topbar).toContainElement(
      screen.getByRole('button', { name: 'Refresh' }),
    );
  });

  it('promotes body tabs into SectionTopbar when primary actions are present', () => {
    const { container } = render(
      <Container
        label="Models"
        tabs={[
          { href: '/models/all', label: 'All' },
          { href: '/models/image', label: 'Image' },
        ]}
        right={<button type="button">Model</button>}
      >
        content
      </Container>,
    );

    const topbar = screen.getByTestId('section-topbar');
    expect(topbar).toContainElement(screen.getByRole('link', { name: 'All' }));
    expect(topbar).toContainElement(
      screen.getByRole('button', { name: 'Model' }),
    );
    // Single module chrome — no second orphan body strip
    expect(
      container.querySelectorAll('[data-testid="section-topbar"]').length,
    ).toBe(1);
  });

  it('keeps classic padded title+actions when there is no local tab nav', () => {
    render(
      <Container label="Users" right={<button type="button">Invite</button>}>
        content
      </Container>,
    );

    expect(screen.queryByTestId('section-topbar')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Users' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Invite' })).toBeInTheDocument();
    expect(screen.getByTestId('container-header-actions')).toContainElement(
      screen.getByRole('button', { name: 'Invite' }),
    );
    expect(screen.getByTestId('container')).toHaveAttribute(
      'data-module-chrome',
      'classic',
    );
  });

  it('keeps equal page insets when the title is chrome-only', () => {
    navigationState.hasCanonicalBreadcrumb = true;

    render(
      <Container fullWidth label="Overview" titleVisibility="sr-only">
        content
      </Container>,
    );

    const container = screen.getByTestId('container');

    expect(container).toHaveClass('py-5', 'sm:py-6');
    expect(container.className).not.toMatch(/\bpt-3\b/);
    expect(container.className).not.toMatch(/\bsm:pt-4\b/);
  });

  it('lets a page declare moduleChrome so an empty SectionTopbar still mounts', () => {
    render(
      <Container label="Clips" titleVisibility="sr-only" moduleChrome>
        content
      </Container>,
    );

    // Declared intent renders the bar shell, not the sr-only-h1 collapse —
    // otherwise it would be pixel-identical to the classic layout it exists
    // to avoid flipping to/from.
    const topbar = screen.getByTestId('section-topbar');
    expect(topbar.tagName).not.toBe('H1');
    expect(screen.getByTestId('container')).toHaveAttribute(
      'data-module-chrome',
      'section-topbar',
    );
  });

  it('keeps the same module chrome across a moduleChrome page as right content appears and disappears', () => {
    const { rerender } = render(
      <Container label="Clips" titleVisibility="sr-only" moduleChrome>
        content
      </Container>,
    );

    expect(screen.getByTestId('container')).toHaveAttribute(
      'data-module-chrome',
      'section-topbar',
    );

    rerender(
      <Container
        label="Clips"
        titleVisibility="sr-only"
        moduleChrome
        right={<button type="button">All projects</button>}
      >
        content
      </Container>,
    );

    expect(screen.getByTestId('container')).toHaveAttribute(
      'data-module-chrome',
      'section-topbar',
    );
    expect(
      screen.getByRole('button', { name: 'All projects' }),
    ).toBeInTheDocument();
  });

  it('keeps classic layout when a page declares moduleChrome={false}, even with tools that would otherwise promote it', () => {
    render(
      <Container
        label="Reports"
        moduleChrome={false}
        leading={<span>Range</span>}
      >
        content
      </Container>,
    );

    expect(screen.queryByTestId('section-topbar')).not.toBeInTheDocument();
    expect(screen.getByTestId('container')).toHaveAttribute(
      'data-module-chrome',
      'classic',
    );
  });

  it('lifts body-only tabs into SectionTopbar (no orphan strip)', () => {
    render(
      <Container
        label="Warm-up"
        tabs={[
          { id: 'accounts', label: 'Accounts' },
          { id: 'create', label: 'Create' },
        ]}
        activeTab="accounts"
        onTabChange={() => undefined}
      >
        content
      </Container>,
    );

    const topbar = screen.getByTestId('section-topbar');
    expect(topbar).toContainElement(
      screen.getByRole('radio', { name: 'Accounts' }),
    );
    expect(screen.getByTestId('container')).toHaveAttribute(
      'data-module-chrome',
      'section-topbar',
    );
  });

  describe('dev-only chrome-mode-change warning', () => {
    beforeEach(() => {
      vi.stubEnv('NODE_ENV', 'development');
    });

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it('warns when the resolved chrome mode changes between renders', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {
        /* silence expected warning */
      });

      const { rerender } = render(
        <Container label="Runs" right={<button type="button">Refresh</button>}>
          content
        </Container>,
      );
      expect(screen.getByTestId('container')).toHaveAttribute(
        'data-module-chrome',
        'classic',
      );

      rerender(
        <Container
          label="Runs"
          titleVisibility="sr-only"
          right={<button type="button">Refresh</button>}
        >
          content
        </Container>,
      );
      expect(screen.getByTestId('container')).toHaveAttribute(
        'data-module-chrome',
        'section-topbar',
      );

      // The logger loads on first use, so the warning lands a tick later.
      await waitFor(() =>
        expect(warnSpy).toHaveBeenCalledWith(
          expect.stringContaining("Container's chrome mode changed"),
          expect.objectContaining({ next: true, previous: false }),
        ),
      );

      warnSpy.mockRestore();
    });

    it('does not warn across renders that keep the same resolved chrome mode', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {
        /* silence in case of an unexpected warning; asserted below */
      });

      const { rerender } = render(
        <Container label="Runs" moduleChrome>
          content
        </Container>,
      );
      rerender(
        <Container label="Runs" moduleChrome>
          more content
        </Container>,
      );

      await settleDeferredLogging();
      expect(warnSpy).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    it('does not warn on the very first render', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {
        /* silence in case of an unexpected warning; asserted below */
      });

      render(
        <Container label="Runs" moduleChrome>
          content
        </Container>,
      );

      await settleDeferredLogging();
      expect(warnSpy).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    it('stays silent outside development', async () => {
      vi.stubEnv('NODE_ENV', 'test');
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {
        /* silence in case of an unexpected warning; asserted below */
      });

      const { rerender } = render(
        <Container label="Runs" right={<button type="button">Refresh</button>}>
          content
        </Container>,
      );
      rerender(
        <Container
          label="Runs"
          titleVisibility="sr-only"
          right={<button type="button">Refresh</button>}
        >
          content
        </Container>,
      );

      await settleDeferredLogging();
      expect(warnSpy).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });
  });
});
