import { render, screen, within } from '@testing-library/react';
import { OutputPaneHeaderContext } from '@ui/layout/agent-output-layout/output-pane-header.context';
import Container from '@ui/layout/container/Container';
import SectionTopbar from '@ui/layout/section-topbar/SectionTopbar';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import { PageHeaderSlotContext } from '@ui/primitives/page-header-slot.context';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';

vi.mock('@genfeedai/contexts/ui/sidebar-navigation-context', () => ({
  useSidebarNavigation: () => ({ hasCanonicalBreadcrumb: true }),
}));

vi.mock('@ui/navigation/parent-page-link/ParentPageLink', () => ({
  default: () => <a href="/parent">Parent page</a>,
}));

type Slots = {
  controls: HTMLElement | null;
  icons: HTMLElement | null;
  primary: HTMLElement | null;
  secondary: HTMLElement | null;
  title: HTMLElement | null;
  tools: HTMLElement | null;
};

function renderInPageHeader(children: ReactNode, slots: Slots | null) {
  return render(
    <PageHeaderSlotContext.Provider
      value={
        slots
          ? {
              controlsElement: slots.controls,
              iconActionsElement: slots.icons,
              primaryElement: slots.primary,
              secondaryElement: slots.secondary,
              titleElement: slots.title,
              toolsElement: slots.tools,
            }
          : null
      }
    >
      {children}
    </PageHeaderSlotContext.Provider>,
  );
}

describe('SectionTopbar in the page header', () => {
  let slots: {
    controls: HTMLElement;
    icons: HTMLElement;
    primary: HTMLElement;
    secondary: HTMLElement;
    title: HTMLElement;
    tools: HTMLElement;
  };

  beforeEach(() => {
    slots = {
      controls: document.createElement('div'),
      icons: document.createElement('div'),
      primary: document.createElement('div'),
      secondary: document.createElement('div'),
      title: document.createElement('div'),
      tools: document.createElement('div'),
    };
    document.body.append(
      slots.title,
      slots.icons,
      slots.secondary,
      slots.controls,
      slots.primary,
      slots.tools,
    );
  });

  afterEach(() => {
    for (const element of Object.values(slots)) {
      element.remove();
    }
  });

  it('puts the link to the parent page above the title', () => {
    renderInPageHeader(<SectionTopbar title="Posts" />, slots);

    const link = within(slots.title).getByRole('link', { name: 'Parent page' });
    expect(link.nextElementSibling).toBe(
      within(slots.title).getByRole('heading', { level: 1 }),
    );
  });

  it('puts the link to the parent page first in an output pane header', () => {
    renderInPageHeader(
      <OutputPaneHeaderContext.Provider value={{ slot: slots.tools }}>
        <SectionTopbar actions={<button type="button">Save</button>} title="" />
      </OutputPaneHeaderContext.Provider>,
      slots,
    );

    expect(slots.tools.firstElementChild).toBe(
      within(slots.tools).getByRole('link', { name: 'Parent page' }),
    );
    expect(within(slots.tools).getByRole('button')).toBeInTheDocument();
    expect(slots.title).toBeEmptyDOMElement();
  });

  it('shows the page title in the header and paints no bar of its own', () => {
    const { container } = renderInPageHeader(
      <SectionTopbar title="Posts" />,
      slots,
    );

    expect(
      within(slots.title).getByRole('heading', { level: 1, name: 'Posts' }),
    ).not.toHaveClass('sr-only');
    expect(container).toBeEmptyDOMElement();
  });

  it('marks a title the breadcrumb already shows, and only that one', () => {
    const { rerender } = renderInPageHeader(
      <Container isTitleInBreadcrumb label="Credits">
        Body
      </Container>,
      slots,
    );
    const title = within(slots.title).getByRole('heading', { level: 1 });
    expect(title).toHaveAttribute('data-in-breadcrumb', 'true');

    rerender(
      <PageHeaderSlotContext.Provider
        value={{
          controlsElement: slots.controls,
          iconActionsElement: slots.icons,
          primaryElement: slots.primary,
          secondaryElement: slots.secondary,
          titleElement: slots.title,
          toolsElement: slots.tools,
        }}
      >
        <Container label="Members">Body</Container>
      </PageHeaderSlotContext.Provider>,
    );
    expect(
      within(slots.title).getByRole('heading', { level: 1 }),
    ).not.toHaveAttribute('data-in-breadcrumb');
  });

  it('puts every button right of the title and keeps search and Filters in the row under it', () => {
    renderInPageHeader(
      <SectionTopbar
        title="Knowledge"
        leading={<input aria-label="Search sources" />}
        overflow={<button type="button">More actions</button>}
        refresh={<button type="button">Refresh</button>}
        actions={
          <SubbarControls
            dateRange={<button type="button">Last 7 days</button>}
            primaryAction={<button type="button">Add source</button>}
            secondaryActions={<button type="button">Import</button>}
            views={<button type="button">Grid</button>}
          />
        }
      />,
      slots,
    );

    for (const name of ['More actions', 'Refresh']) {
      expect(
        within(slots.icons).getByRole('button', { name }),
      ).toBeInTheDocument();
    }
    expect(
      within(slots.secondary).getByRole('button', { name: 'Import' }),
    ).toBeInTheDocument();
    expect(
      within(slots.primary).getByRole('button', { name: 'Add source' }),
    ).toBeInTheDocument();
    expect(
      within(slots.tools).getByRole('textbox', { name: 'Search sources' }),
    ).toBeInTheDocument();
    for (const name of ['Grid', 'Last 7 days']) {
      expect(
        within(slots.tools).getByRole('button', { name }),
      ).toBeInTheDocument();
    }
    expect(
      within(slots.tools).queryByRole('button', { name: 'Refresh' }),
    ).toBeNull();
    expect(
      within(slots.tools).queryByRole('button', { name: 'Add source' }),
    ).toBeNull();
  });

  it('leaves no box beside the search when every page button moved to the title row', () => {
    renderInPageHeader(
      <Container
        label="Models"
        leading={<input aria-label="Search models" />}
        right={
          <SubbarControls
            primaryAction={<button type="button">Add model</button>}
          />
        }
      >
        content
      </Container>,
      slots,
    );

    expect(
      within(slots.primary).getByRole('button', { name: 'Add model' }),
    ).toBeInTheDocument();
    // The box hides itself only while it is empty; a leftover wrapper keeps it
    // visible and the search stops short of the content edge.
    expect(
      within(slots.tools).getByTestId('section-topbar-actions'),
    ).toBeEmptyDOMElement();
  });

  it('moves tabs that do not fit beside the search to their own line', () => {
    renderInPageHeader(
      <SectionTopbar
        title="Cameras"
        leading={<input aria-label="Search elements" />}
        tabs={<nav aria-label="Elements">Cameras</nav>}
      />,
      slots,
    );

    const tabs = within(slots.tools).getByTestId('section-topbar-tabs');
    expect(tabs).toHaveClass('min-w-0', 'max-w-full');
    expect(tabs.parentElement).toHaveClass('flex-wrap');
    expect(tabs).toContainElement(
      screen.getByRole('navigation', { name: 'Elements' }),
    );
  });

  it('puts the controls in the controls row under the title', () => {
    const { container } = renderInPageHeader(
      <SectionTopbar
        title="Posts"
        actions={<button type="button">Filters</button>}
        leading={<button type="button">Previous period</button>}
        overflow={<button type="button">More actions</button>}
        refresh={<button type="button">Refresh</button>}
      />,
      slots,
    );

    for (const name of ['Filters', 'Previous period']) {
      expect(
        within(slots.tools).getByRole('button', { name }),
      ).toBeInTheDocument();
    }
    for (const name of ['More actions', 'Refresh']) {
      expect(
        within(slots.icons).getByRole('button', { name }),
      ).toBeInTheDocument();
    }
    expect(container).not.toContainElement(
      screen.getByRole('button', { name: 'Filters' }),
    );
  });

  it('puts the controls of a page without a search right of the title, with no row under it', () => {
    renderInPageHeader(
      <SectionTopbar
        title="Organizations"
        actions={
          <SubbarControls
            filters={<button type="button">Filters</button>}
            primaryAction={<button type="button">Provision account</button>}
          />
        }
      />,
      slots,
    );

    expect(
      within(slots.primary).getByRole('button', { name: 'Provision account' }),
    ).toBeInTheDocument();
    expect(
      within(slots.controls).getByRole('button', { name: 'Filters' }),
    ).toBeInTheDocument();
    expect(slots.tools).toBeEmptyDOMElement();
  });

  it('puts a "..." menu passed as actions right of the title when the page has no search', () => {
    renderInPageHeader(
      <SectionTopbar
        title="Jorge recap"
        titleVisibility="sr-only"
        actions={<button type="button">More actions</button>}
      />,
      slots,
    );

    expect(
      within(slots.controls).getByRole('button', { name: 'More actions' }),
    ).toBeInTheDocument();
    expect(slots.tools).toBeEmptyDOMElement();
  });

  it('keeps the controls under the title when the page has a search', () => {
    renderInPageHeader(
      <SectionTopbar
        title="Organizations"
        leading={<input aria-label="Search organizations" />}
        actions={<button type="button">Filters</button>}
      />,
      slots,
    );

    expect(
      within(slots.tools).getByRole('button', { name: 'Filters' }),
    ).toBeInTheDocument();
    expect(slots.controls).toBeEmptyDOMElement();
  });

  it('puts the tabs of a page without a search on the title row, after Refresh and before the buttons', () => {
    renderInPageHeader(
      <SectionTopbar
        title="Agent settings"
        refresh={<button type="button">Refresh</button>}
        tabs={<nav aria-label="Agent sections">Defaults</nav>}
        actions={
          <SubbarControls
            primaryAction={<button type="button">Save</button>}
            secondaryActions={<button type="button">Writing voice</button>}
          />
        }
      />,
      slots,
    );

    const tabs = within(slots.icons).getByRole('navigation', {
      name: 'Agent sections',
    });
    expect(
      within(slots.icons).getByRole('button', { name: 'Refresh' }),
    ).toBeInTheDocument();
    expect(tabs.parentElement).toHaveClass('order-last');
    // On a phone they come after the page's buttons and before Filters.
    expect(tabs.parentElement).toHaveClass(
      '@max-[640px]:order-2',
      '@max-[640px]:max-w-full',
    );
    expect(
      within(slots.secondary).getByRole('button', { name: 'Writing voice' }),
    ).toBeInTheDocument();
    expect(
      within(slots.primary).getByRole('button', { name: 'Save' }),
    ).toBeInTheDocument();
    expect(slots.tools).toBeEmptyDOMElement();
  });

  it('puts tabs alone on the title row with no row under it', () => {
    renderInPageHeader(
      <SectionTopbar
        title="Agent settings"
        tabs={<nav aria-label="Agent sections">Defaults</nav>}
      />,
      slots,
    );

    expect(
      within(slots.icons).getByRole('navigation', { name: 'Agent sections' }),
    ).toBeInTheDocument();
    expect(slots.tools).toBeEmptyDOMElement();
  });

  it('keeps the tabs beside the search in the row under the title', () => {
    renderInPageHeader(
      <SectionTopbar
        title="Knowledge"
        leading={<input aria-label="Search sources" />}
        tabs={<nav aria-label="Knowledge sections">All</nav>}
      />,
      slots,
    );

    expect(
      within(slots.tools).getByRole('navigation', {
        name: 'Knowledge sections',
      }),
    ).toBeInTheDocument();
    expect(slots.icons).toBeEmptyDOMElement();
  });

  it('paints nothing until the header has mounted', () => {
    renderInPageHeader(
      <SectionTopbar
        title="Posts"
        actions={<button type="button">Filters</button>}
      />,
      {
        controls: null,
        icons: null,
        primary: null,
        secondary: null,
        title: null,
        tools: null,
      },
    );

    expect(screen.queryByRole('button', { name: 'Filters' })).toBeNull();
  });

  it('shows the title of an output pane in the page header and keeps its controls in the pane', () => {
    const paneHeader = document.createElement('div');
    document.body.append(paneHeader);
    renderInPageHeader(
      <OutputPaneHeaderContext.Provider value={{ slot: paneHeader }}>
        <SectionTopbar
          title="Turbo"
          titleVisibility="sr-only"
          actions={
            <SubbarControls
              filters={<button type="button">Filters</button>}
              primaryAction={<button type="button">All projects</button>}
            />
          }
        />
      </OutputPaneHeaderContext.Provider>,
      slots,
    );

    for (const name of ['Filters', 'All projects']) {
      expect(
        within(paneHeader).getByRole('button', { name }),
      ).toBeInTheDocument();
    }
    // The top bar breadcrumb names the page: no title in the content panel.
    expect(slots.title).toBeEmptyDOMElement();
    expect(screen.getByRole('heading', { name: 'Turbo' })).toHaveClass(
      'sr-only',
    );
    expect(slots.primary).toBeEmptyDOMElement();
    expect(slots.secondary).toBeEmptyDOMElement();
    expect(slots.tools).toBeEmptyDOMElement();
    paneHeader.remove();
  });

  it('keeps the main button in the controls where there is no page header', () => {
    renderInPageHeader(
      <SectionTopbar
        title="Posts"
        actions={
          <SubbarControls
            primaryAction={<button type="button">New post</button>}
          />
        }
      />,
      null,
    );

    expect(
      screen.getByRole('button', { name: 'New post' }),
    ).toBeInTheDocument();
  });
});
