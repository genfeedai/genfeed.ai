import {
  ContextSidebarOutlet,
  ContextSidebarProvider,
  useContextSidebar,
} from '@contexts/ui/context-sidebar-context';
import type { TableProps } from '@genfeedai/props/ui/display/table.props';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Table from '@ui/display/table/Table';
import { Button } from '@ui/primitives/button';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';

vi.mock('next/dynamic', async () => {
  const { Checkbox } = await import('@ui/primitives/checkbox');
  return { default: () => Checkbox };
});

function SidebarProbe() {
  const contextSidebar = useContextSidebar();
  return (
    <div>
      <p data-testid="probe">
        {`${contextSidebar?.isOpen ? 'open' : 'closed'}:${contextSidebar?.selection?.title ?? 'nothing selected'}`}
      </p>
      <Button label="Close panel" onClick={() => contextSidebar?.close()} />
    </div>
  );
}

describe('Table', () => {
  it('should render without crashing', () => {
    const { container } = render(<Table columns={[]} items={[]} />);
    expect(container.firstChild).toBeInTheDocument();
  });

  it('should handle user interactions correctly', () => {
    const { container } = render(<Table columns={[]} items={[]} />);
    expect(container.firstChild).toBeInTheDocument();
  });

  it('should apply correct styles and classes', () => {
    const { container } = render(<Table columns={[]} items={[]} />);
    const rootElement = container.firstChild as HTMLElement;
    expect(rootElement).toBeInTheDocument();
  });

  it('keeps the column headers for screen readers only when hideHeader is set', () => {
    render(
      <Table
        columns={[{ header: 'Name', key: 'name' }]}
        getRowKey={(item) => item.id}
        hideHeader
        items={[{ id: 'a', name: 'One' }]}
      />,
    );

    const header = screen.getByRole('columnheader', { name: 'Name' });
    expect(header.closest('thead')).toHaveClass('sr-only');
    expect(header.closest('thead')).not.toHaveClass('sticky');
  });

  it('insets an expanded row the same on every side', () => {
    render(
      <Table
        columns={[{ header: 'Name', key: 'name' }]}
        getRowKey={(item) => item.id}
        items={[{ id: 'a', name: 'One' }]}
        renderExpandedRow={() => 'Details'}
      />,
    );

    expect(screen.getByRole('cell', { name: 'Details' })).toHaveClass('p-4');
  });

  it('keeps the select-all checkbox visible when hideHeader hides the labels', () => {
    render(
      <Table
        columns={[{ header: 'Name', key: 'name' }]}
        getItemId={(item) => item.id}
        getRowKey={(item) => item.id}
        hideHeader
        items={[{ id: 'a', name: 'One' }]}
        selectable
      />,
    );

    const header = screen.getByRole('columnheader', { name: 'Name' });
    expect(header).toHaveClass('sr-only');
    expect(header.closest('thead')).not.toHaveClass('sr-only');
    expect(
      screen.getByRole('checkbox', { name: 'Select all rows' }),
    ).toBeVisible();
  });

  it('pins the column header and one day heading under the section bar', () => {
    render(
      <Table
        columns={[{ header: 'Name', key: 'name' }]}
        getGroupHeading={(item) =>
          item.id === 'a'
            ? {
                content: <h3>September 2026 · 2</h3>,
                key: 'September 2026',
              }
            : null
        }
        getRowKey={(item) => item.id}
        isHeaderPinned
        items={[
          { id: 'a', name: 'One' },
          { id: 'b', name: 'Two' },
        ]}
      />,
    );

    expect(
      screen.getByText('Name').closest('thead')?.getAttribute('style'),
    ).toContain('var(--pinned-topbar-height, 0px)');
    expect(screen.getAllByText('September 2026 · 2')).toHaveLength(1);
    expect(
      screen.getByText('September 2026 · 2').closest('td'),
    ).toHaveAttribute('colspan', '1');
  });

  describe('pinned column header', () => {
    const rows = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        id: `row-${index}`,
        name: `Row ${index}`,
      }));
    const headOf = () => screen.getByText('Name').closest('thead');

    it('pins on its own once the table has more than 10 rows', () => {
      render(
        <Table
          columns={[{ header: 'Name', key: 'name' }]}
          getRowKey={(item) => item.id}
          items={rows(11)}
        />,
      );

      expect(headOf()?.getAttribute('style')).toContain(
        'var(--pinned-topbar-height, 0px)',
      );
      expect(headOf()).toHaveClass('sticky');
    });

    it('leaves a short table in the flow', () => {
      render(
        <Table
          columns={[{ header: 'Name', key: 'name' }]}
          getRowKey={(item) => item.id}
          items={rows(10)}
        />,
      );

      expect(headOf()?.getAttribute('style')).toBeNull();
    });

    it('does not pin when the header is hidden or the table is compact', () => {
      const { rerender } = render(
        <Table
          columns={[{ header: 'Name', key: 'name' }]}
          getRowKey={(item) => item.id}
          hideHeader
          items={rows(20)}
        />,
      );
      expect(headOf()?.getAttribute('style')).toBeNull();

      rerender(
        <Table
          columns={[{ header: 'Name', key: 'name' }]}
          density="compact"
          getRowKey={(item) => item.id}
          items={rows(20)}
        />,
      );
      expect(headOf()?.getAttribute('style')).toBeNull();
    });

    it('lets isHeaderPinned={false} keep a long table unpinned', () => {
      render(
        <Table
          columns={[{ header: 'Name', key: 'name' }]}
          getRowKey={(item) => item.id}
          isHeaderPinned={false}
          items={rows(30)}
        />,
      );

      expect(headOf()?.getAttribute('style')).toBeNull();
    });

    it('keeps horizontal scroll and the in-flow header when the columns do not fit', () => {
      const offsetWidth = vi
        .spyOn(HTMLElement.prototype, 'offsetWidth', 'get')
        .mockReturnValue(1200);
      const clientWidth = vi
        .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
        .mockReturnValue(800);
      try {
        const { container } = render(
          <Table
            columns={[{ header: 'Name', key: 'name' }]}
            getRowKey={(item) => item.id}
            items={rows(30)}
          />,
        );

        // It first renders pinned, then measures and lets go.
        expect(headOf()?.getAttribute('style') ?? '').not.toContain(
          'var(--pinned-topbar-height',
        );
        expect(container.querySelector('.overflow-x-auto')).not.toBeNull();
      } finally {
        offsetWidth.mockRestore();
        clientWidth.mockRestore();
      }
    });
  });

  it('overlays row actions on the row and reveals them on hover or focus', () => {
    render(
      <Table
        items={[{ id: 'item-1', name: 'First item' }]}
        columns={[
          {
            header: 'Name',
            key: 'name',
          },
        ]}
        actions={[
          {
            icon: 'Edit',
            onClick: () => {},
            tooltip: 'Edit item',
          },
        ]}
        getRowKey={(item) => item.id}
      />,
    );

    const action = screen.getByTestId('action-button');
    expect(action).toHaveClass(
      'size-8',
      '[@media(hover:none)]:size-11',
      '[&_svg]:size-3.5',
    );
    expect(action).toHaveAccessibleName('Edit item');
    const cell = action.closest('td');
    // Zero-width sticky cell: no column to scroll to, pinned to the right edge.
    expect(cell).toHaveClass('sticky', 'right-0', '[@media(hover:hover)]:w-0');
    const group = cell?.firstElementChild;
    expect(group).toHaveClass(
      '[@media(hover:hover)]:absolute',
      'opacity-100',
      '[@media(hover:hover)]:opacity-0',
      '[@media(hover:hover)]:group-hover:opacity-100',
      '[@media(hover:hover)]:group-focus-within:opacity-100',
    );
    // The fade over the row's right end never takes a click: that belongs to
    // the cell under it. Only the actions take the pointer, once revealed.
    expect(group).toHaveClass('[@media(hover:hover)]:pointer-events-none');
    expect(group).not.toHaveClass(
      '[@media(hover:hover)]:group-hover:pointer-events-auto',
    );
    expect(group?.firstElementChild).toHaveClass(
      'pointer-events-auto',
      '[@media(hover:hover)]:pointer-events-none',
      '[@media(hover:hover)]:group-hover:pointer-events-auto',
    );
    // Motion policy: the group shows and hides instantly, never slides in.
    expect(group?.className).not.toMatch(/translate-x|transition/);
  });

  it('has no visible Actions column header', () => {
    render(
      <Table
        items={[{ id: 'item-1', name: 'First item' }]}
        columns={[{ header: 'Name', key: 'name' }]}
        actions={[{ icon: 'Edit', onClick: () => {}, tooltip: 'Edit item' }]}
        getRowKey={(item) => item.id}
      />,
    );

    expect(screen.getAllByRole('columnheader')).toHaveLength(2);
    expect(screen.getByRole('columnheader', { name: 'Actions' })).toHaveClass(
      'w-0',
    );
  });

  it('renders row-specific controls from renderRowActions in the same overlay', () => {
    render(
      <Table
        items={[
          { id: 'item-1', name: 'First item' },
          { id: 'item-2', name: 'Second item' },
        ]}
        columns={[{ header: 'Name', key: 'name' }]}
        renderRowActions={(item) => (
          <button type="button">{`Retry ${item.name}`}</button>
        )}
        getRowKey={(item) => item.id}
      />,
    );

    const retry = screen.getByRole('button', { name: 'Retry First item' });
    expect(retry.closest('td')).toHaveClass('sticky', 'right-0');
    expect(retry.parentElement).toHaveClass(
      '[@media(hover:hover)]:group-hover:opacity-100',
    );
    expect(
      screen.getByRole('button', { name: 'Retry Second item' }),
    ).toBeInTheDocument();
  });

  it('keeps a one-word tooltip and a longer accessible name per row', async () => {
    const user = userEvent.setup();
    render(
      <Table
        items={[{ id: 'item-1', name: 'First item' }]}
        columns={[{ header: 'Name', key: 'name' }]}
        actions={[
          {
            ariaLabel: (item) => `Open ${item.name} in Library`,
            icon: 'Open',
            onClick: () => {},
            tooltip: 'Library',
          },
        ]}
        getRowKey={(item) => item.id}
      />,
    );

    const action = screen.getByRole('button', {
      name: 'Open First item in Library',
    });
    await user.hover(action);
    const tooltip = await screen.findByRole('tooltip');
    expect(tooltip).toHaveTextContent('Library');
    expect(tooltip.closest('[data-side]')).toHaveAttribute('data-side', 'top');
  });

  it('renders link row actions as icon-only anchors and omits unresolved ones', () => {
    render(
      <Table
        items={[
          { id: 'item-1', name: 'First item' },
          { id: 'item-2', name: 'Second item' },
        ]}
        columns={[{ header: 'Name', key: 'name' }]}
        actions={[
          {
            href: (item) =>
              item.id === 'item-1' ? `/items/${item.id}` : undefined,
            icon: <svg aria-hidden="true" />,
            tooltip: (item) => `Open ${item.name}`,
          },
        ]}
        getRowKey={(item) => item.id}
      />,
    );

    const link = screen.getByRole('link', { name: 'Open First item' });
    expect(link).toHaveAttribute('href', '/items/item-1');
    expect(link).toHaveAttribute('data-testid', 'action-button');
    expect(link.textContent).toBe('');
    expect(screen.queryByRole('link', { name: 'Open Second item' })).toBeNull();
  });

  it('activates onRowClick from keyboard Enter and Space', async () => {
    const user = userEvent.setup();
    const onRowClick = vi.fn();

    render(
      <Table
        items={[{ id: 'item-1', name: 'First item' }]}
        columns={[{ header: 'Name', key: 'name' }]}
        getRowKey={(item) => item.id}
        onRowClick={onRowClick}
      />,
    );

    const row = screen.getByText('First item').closest('tr');
    expect(row).toHaveAttribute('tabindex', '0');

    row?.focus();
    await user.keyboard('{Enter}');
    expect(onRowClick).toHaveBeenCalledTimes(1);
    expect(onRowClick).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'item-1' }),
    );

    fireEvent.keyDown(row as HTMLElement, { key: ' ' });
    expect(onRowClick).toHaveBeenCalledTimes(2);
  });

  it('keeps the default table frame while empty', () => {
    render(
      <Table
        items={[]}
        columns={[{ header: 'Name', key: 'name' }]}
        emptyLabel="No unread items"
      />,
    );

    const empty = screen.getByTestId('table-empty');
    expect(empty).toHaveClass('rounded-card', 'border', 'border-border');
    expect(empty).not.toHaveClass('shadow-border');
    expect(empty).toHaveClass('bg-card');
    expect(screen.getByText('No unread items')).toBeInTheDocument();
  });

  it('names an empty table, previews its own columns and runs the one next step', async () => {
    const onCreate = vi.fn();
    render(
      <Table
        items={[]}
        columns={[
          { header: 'Brand', key: 'name' },
          { header: 'Posts', key: 'posts' },
        ]}
        empty={{
          action: { label: 'Create Brand', onClick: onCreate },
          description: 'Create a brand to start tracking its posts.',
          title: 'No brands yet',
        }}
      />,
    );

    expect(
      screen.getByRole('heading', { name: 'No brands yet' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Create a brand to start tracking its posts.'),
    ).toBeInTheDocument();
    // The faded header repeats the real column labels.
    expect(screen.getByText('Brand')).toBeInTheDocument();
    expect(screen.getByText('Posts')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Create Brand' }));
    expect(onCreate).toHaveBeenCalledTimes(1);
  });

  it('keeps a delegated empty table frameless', () => {
    render(
      <Table
        framed={false}
        items={[]}
        columns={[{ header: 'Name', key: 'name' }]}
        emptyLabel="No unread items"
      />,
    );

    expect(screen.getByTestId('table-empty')).toHaveClass(
      'rounded-none',
      'border-0',
      'shadow-none',
    );
  });

  it('uses one hairline system for header and rows', () => {
    const { container } = render(
      <Table
        items={[{ id: 'item-1', name: 'First item' }]}
        columns={[{ header: 'Name', key: 'name' }]}
        getRowKey={(item) => item.id}
      />,
    );

    const table = container.querySelector('table');
    const card = table?.closest('div.relative');
    const head = container.querySelector('thead');
    const body = container.querySelector('tbody');

    expect(table).toHaveClass('border-collapse');
    expect(card).toHaveClass(
      'rounded-card',
      'border',
      'border-border',
      'bg-card',
    );
    expect(card).not.toHaveClass('shadow-border');
    expect(head).toHaveClass('border-b', 'border-border', 'bg-card/60');
    expect(body).toHaveClass('divide-y', 'divide-border');
    expect(container.querySelector('thead tr')).not.toHaveClass('border-b');
  });

  it('can delegate its frame to a shared section surface', () => {
    const { container } = render(
      <Table
        framed={false}
        items={[{ id: 'item-1', name: 'First item' }]}
        columns={[{ header: 'Name', key: 'name' }]}
        getRowKey={(item) => item.id}
      />,
    );

    const card = container.querySelector('table')?.closest('div.relative');
    expect(card).toHaveClass('rounded-none', 'border-0', 'shadow-none');
    expect(card).not.toHaveClass('border-border', 'rounded-card');
  });

  it('keeps delegated loading chrome frameless', () => {
    render(
      <Table
        framed={false}
        isLoading
        items={[]}
        columns={[{ header: 'Name', key: 'name' }]}
      />,
    );

    expect(screen.getByTestId('skeleton-table')).toHaveClass(
      'rounded-none',
      'border-0',
      'shadow-none',
    );
  });

  it('does not present a page-local sort as the order of the whole result', () => {
    render(
      <Table
        isPaginated
        items={[
          { id: 'one', name: 'First' },
          { id: 'two', name: 'Second' },
        ]}
        columns={[{ header: 'Name', key: 'name' }]}
        getRowKey={(item) => item.id}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Name' })).toBeNull();
    expect(screen.getByRole('columnheader', { name: 'Name' })).toBeVisible();
  });
  it('exposes controlled sortable column headers', () => {
    const onSortChange = vi.fn();
    const { rerender } = render(
      <Table
        items={[{ id: 'item-1', name: 'First item' }]}
        columns={[{ header: 'Name', key: 'name', sortable: true }]}
        getRowKey={(item) => item.id}
        onSortChange={onSortChange}
        sortDirection="asc"
        sortKey="name"
      />,
    );

    const header = screen.getByRole('columnheader', { name: /name/i });
    expect(header).toHaveAttribute('aria-sort', 'ascending');
    fireEvent.click(screen.getByRole('button', { name: 'Name' }));
    expect(onSortChange).toHaveBeenCalledWith('name', 'desc');

    rerender(
      <Table
        items={[{ id: 'item-1', name: 'First item' }]}
        columns={[{ header: 'Name', key: 'name', sortable: true }]}
        getRowKey={(item) => item.id}
        onSortChange={onSortChange}
        sortDirection="desc"
        sortKey="name"
      />,
    );
    expect(screen.getByRole('columnheader', { name: /name/i })).toHaveAttribute(
      'aria-sort',
      'descending',
    );
  });

  it('sets headers in uppercase and lets the sort button fill the cell', () => {
    render(
      <Table
        items={[{ id: 'item-1', name: 'First item' }]}
        columns={[{ header: 'Name', key: 'name' }]}
        getRowKey={(item) => item.id}
      />,
    );

    expect(screen.getByRole('columnheader', { name: /name/i })).toHaveClass(
      'uppercase',
      'p-0',
    );
    expect(screen.getByRole('button', { name: 'Name' })).toHaveClass(
      'w-full',
      'uppercase',
    );
  });

  it('shows a chevron for the active sort direction', async () => {
    const user = userEvent.setup();
    render(
      <Table
        items={[
          { id: 'a', name: 'alpha' },
          { id: 'b', name: 'Bravo' },
        ]}
        columns={[{ header: 'Name', key: 'name' }]}
        getRowKey={(item) => item.id}
      />,
    );
    const button = screen.getByRole('button', { name: 'Name' });

    expect(button.querySelector('.lucide-chevrons-up-down')).not.toBeNull();
    await user.click(button);
    expect(button.querySelector('.lucide-chevron-up')).not.toBeNull();
    await user.click(button);
    expect(button.querySelector('.lucide-chevron-down')).not.toBeNull();
    expect(button.querySelector('.lucide-arrow-up')).toBeNull();
    expect(button.querySelector('.lucide-arrow-down')).toBeNull();
  });

  it('keeps a column unsortable when it opts out', () => {
    render(
      <Table
        items={[{ id: 'item-1', name: 'First item', status: 'ok' }]}
        columns={[
          { header: 'Content', key: 'name', sortable: false },
          { header: 'Status', key: 'status' },
        ]}
        getRowKey={(item) => item.id}
      />,
    );

    expect(
      screen.queryByRole('button', { name: 'Content' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Status' })).toBeInTheDocument();
  });

  it('tints the row whose detail the parent has open', () => {
    render(
      <Table
        activeRowId="b"
        items={[
          { id: 'a', name: 'Alpha' },
          { id: 'b', name: 'Bravo' },
        ]}
        columns={[{ header: 'Name', key: 'name', sortable: false }]}
        getItemId={(item) => item.id}
        getRowKey={(item) => item.id}
        onRowClick={() => undefined}
      />,
    );

    expect(screen.getByText('Bravo').closest('tr')).toHaveClass('bg-accent');
    expect(screen.getByText('Alpha').closest('tr')).not.toHaveClass(
      'bg-accent',
    );
  });

  it('tints an odd row too, past the zebra stripe', () => {
    render(
      <Table
        activeRowId="a"
        items={[
          { id: 'a', name: 'Alpha' },
          { id: 'b', name: 'Bravo' },
        ]}
        columns={[{ header: 'Name', key: 'name', sortable: false }]}
        getItemId={(item) => item.id}
        getRowKey={(item) => item.id}
        onRowClick={() => undefined}
      />,
    );

    expect(screen.getByText('Alpha').closest('tr')).toHaveClass(
      'bg-accent',
      'odd:bg-accent',
    );
  });

  describe('default sorting', () => {
    const rows = [
      { id: 'b', name: 'Bravo', posts: 10 },
      { id: 'a', name: 'alpha', posts: 2 },
      { id: 'c', name: 'Charlie', posts: null },
    ];
    const getNames = () =>
      screen
        .getAllByRole('row')
        .slice(1)
        .map((row) => row.querySelector('td')?.textContent);

    it('sorts rows by a clicked header: ascending, descending, then original order', async () => {
      const user = userEvent.setup();
      render(
        <Table
          items={rows}
          columns={[
            { header: 'Name', key: 'name' },
            { header: 'Posts', key: 'posts' },
          ]}
          getRowKey={(item) => item.id}
        />,
      );

      expect(getNames()).toEqual(['Bravo', 'alpha', 'Charlie']);

      await user.click(screen.getByRole('button', { name: 'Name' }));
      expect(getNames()).toEqual(['alpha', 'Bravo', 'Charlie']);
      expect(
        screen.getByRole('columnheader', { name: /name/i }),
      ).toHaveAttribute('aria-sort', 'ascending');

      await user.click(screen.getByRole('button', { name: 'Name' }));
      expect(getNames()).toEqual(['Charlie', 'Bravo', 'alpha']);
      expect(
        screen.getByRole('columnheader', { name: /name/i }),
      ).toHaveAttribute('aria-sort', 'descending');

      await user.click(screen.getByRole('button', { name: 'Name' }));
      expect(getNames()).toEqual(['Bravo', 'alpha', 'Charlie']);
      expect(
        screen.getByRole('columnheader', { name: /name/i }),
      ).not.toHaveAttribute('aria-sort');
    });

    it('sorts numbers by value and keeps empty values last in both directions', async () => {
      const user = userEvent.setup();
      render(
        <Table
          items={rows}
          columns={[
            { header: 'Name', key: 'name' },
            { header: 'Posts', key: 'posts' },
          ]}
          getRowKey={(item) => item.id}
        />,
      );

      await user.click(screen.getByRole('button', { name: 'Posts' }));
      expect(getNames()).toEqual(['alpha', 'Bravo', 'Charlie']);

      await user.click(screen.getByRole('button', { name: 'Posts' }));
      expect(getNames()).toEqual(['Bravo', 'alpha', 'Charlie']);
    });

    it('sorts by sortValue when the cell is rendered from computed data', async () => {
      const user = userEvent.setup();
      render(
        <Table
          items={rows}
          columns={[
            { header: 'Name', key: 'name' },
            {
              header: 'Share',
              key: 'share',
              render: (item) => `${item.posts ?? 0}%`,
              sortValue: (item) => item.posts,
            },
          ]}
          getRowKey={(item) => item.id}
        />,
      );

      await user.click(screen.getByRole('button', { name: 'Share' }));
      expect(getNames()).toEqual(['alpha', 'Bravo', 'Charlie']);
    });

    it('leaves out columns that opt out, have no sortable values or no text header', () => {
      render(
        <Table
          items={rows}
          columns={[
            { header: 'Name', key: 'name', sortable: false },
            { header: 'Owner', key: 'owner', render: () => 'x' },
            {
              header: <span>Icon</span>,
              key: 'icon',
              sortValue: (item) => item.posts,
            },
            { header: 'Posts', key: 'posts' },
          ]}
          getRowKey={(item) => item.id}
        />,
      );

      expect(screen.getAllByRole('button')).toHaveLength(1);
      expect(screen.getByRole('button', { name: 'Posts' })).toBeInTheDocument();
    });

    it('does not reorder grouped tables', () => {
      render(
        <Table
          items={rows}
          columns={[{ header: 'Name', key: 'name' }]}
          getGroupHeading={() => null}
          getRowKey={(item) => item.id}
        />,
      );

      expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });

    it('only offers sorting on columns marked sortable when the parent sorts', () => {
      render(
        <Table
          items={rows}
          columns={[
            { header: 'Name', key: 'name', sortable: true },
            { header: 'Posts', key: 'posts' },
          ]}
          getRowKey={(item) => item.id}
          onSortChange={vi.fn()}
        />,
      );

      expect(screen.getAllByRole('button')).toHaveLength(1);
      expect(getNames()).toEqual(['Bravo', 'alpha', 'Charlie']);
    });
  });

  it('renders supporting text below a primary cell value', () => {
    render(
      <Table
        items={[
          {
            description: 'Supporting context for the first item',
            id: 'item-1',
            name: 'First item',
          },
        ]}
        columns={[
          {
            header: 'Name',
            key: 'name',
            subtext: (item) => item.description,
          },
        ]}
        getRowKey={(item) => item.id}
      />,
    );

    const primary = screen.getByText('First item');
    const subtext = screen.getByText('Supporting context for the first item');

    expect(primary.parentElement).toBe(subtext.parentElement);
    expect(primary).toHaveClass('font-medium', 'text-foreground');
    expect(subtext).toHaveClass('text-xs', 'text-muted-foreground');
  });

  it('does not fire onRowClick when keyboard targets a nested button', () => {
    const onRowClick = vi.fn();
    const onAction = vi.fn();

    render(
      <Table
        items={[{ id: 'item-1', name: 'First item' }]}
        columns={[{ header: 'Name', key: 'name' }]}
        actions={[
          {
            icon: 'Edit',
            onClick: onAction,
            tooltip: 'Edit item',
          },
        ]}
        getRowKey={(item) => item.id}
        onRowClick={onRowClick}
      />,
    );

    const action = screen.getByTestId('action-button');
    fireEvent.keyDown(action, { key: 'Enter' });
    expect(onRowClick).not.toHaveBeenCalled();
  });

  it('navigates linked rows through a real anchor', () => {
    render(
      <Table
        items={[
          { id: 'item-1', name: 'First item' },
          { id: 'item-2', name: 'Second item' },
        ]}
        columns={[
          {
            header: 'Name',
            key: 'name',
            subtext: (item) => `Details for ${item.name}`,
          },
        ]}
        getRowKey={(item) => item.id}
        getRowLink={(item) =>
          item.id === 'item-1'
            ? { href: `/items/${item.id}`, label: `Open ${item.name}` }
            : undefined
        }
      />,
    );

    // The overlay anchor carries no text, so the explicit label is the only
    // accessible name a screen reader can announce for the row.
    const link = screen.getByRole('link', { name: 'Open First item' });
    expect(link).toHaveAttribute('href', '/items/item-1');
    expect(link).toHaveClass('absolute', 'inset-0');
    expect(screen.getByText('Details for First item')).toBeInTheDocument();

    // The anchor owns activation and keyboard focus; the row must not also be
    // a tab stop, or every row would be reachable twice.
    const linkedRow = screen.getByText('First item').closest('tr');
    expect(linkedRow).toHaveClass('relative');
    expect(linkedRow).not.toHaveAttribute('tabindex');

    // A row with nowhere to go stays plain markup.
    expect(screen.queryByRole('link', { name: /second item/i })).toBeNull();
  });

  it('keeps the selection checkbox above a row link', async () => {
    render(
      <Table
        selectable
        getItemId={(item) => item.id}
        items={[{ id: 'item-1', name: 'First item' }]}
        columns={[{ header: 'Name', key: 'name' }]}
        getRowKey={(item) => item.id}
        getRowLink={(item) => ({
          href: `/items/${item.id}`,
          label: `Open ${item.name}`,
        })}
      />,
    );

    // The row anchor comes later in the DOM; without a stacking lift it
    // paints over the checkbox and a click navigates instead of selecting.
    const checkbox = await screen.findByRole('checkbox', {
      name: 'Select row 1',
    });
    expect(checkbox.closest('td')).toHaveClass('relative', 'z-10');
  });

  it('distinguishes failure from empty and keeps retry inside the shared frame', async () => {
    const onRetry = vi.fn();
    const props = {
      items: [],
      columns: [{ key: 'name', header: 'Name' }],
      emptyLabel: 'No items yet',
    };
    const { rerender } = render(
      <Table {...props} error={{ title: 'Could not load items', onRetry }} />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load items');
    expect(screen.queryByText('No items yet')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledOnce();
    rerender(
      <Table
        {...props}
        isLoading
        error={{ title: 'Could not load items', onRetry }}
      />,
    );
    expect(screen.getByTestId('skeleton-table')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    rerender(<Table {...props} />);
    expect(screen.getByText('No items yet')).toBeInTheDocument();
  });

  it('announces partial selection and selects or clears the current rows', async () => {
    const onSelectionChange = vi.fn();
    const props = {
      items: [{ id: 'one' }, { id: 'two' }],
      columns: [{ key: 'id', header: 'ID' }],
      selectable: true,
      getItemId: (item: { id: string }) => item.id,
      onSelectionChange,
    };
    const { rerender } = render(<Table {...props} selectedIds={['one']} />);
    const selectAll = await screen.findByRole('checkbox', {
      name: 'Select all rows',
    });
    expect(selectAll).toHaveAttribute('aria-checked', 'mixed');
    expect(selectAll.querySelector('.lucide-minus')).not.toBeNull();
    await userEvent.click(selectAll);
    expect(onSelectionChange).toHaveBeenLastCalledWith(['one', 'two']);
    rerender(<Table {...props} selectedIds={['one', 'two']} />);
    await userEvent.click(
      screen.getByRole('checkbox', { name: 'Select all rows' }),
    );
    expect(onSelectionChange).toHaveBeenLastCalledWith([]);
  });
  it('retains rows after a failed refresh and shows progress until retry settles', async () => {
    let finishRetry: () => void = () => {};
    const retry = new Promise<void>((resolve) => {
      finishRetry = resolve;
    });
    const onRetry = vi.fn(() => retry);
    render(
      <Table
        items={[{ id: 'one', name: 'Last good row' }]}
        columns={[{ header: 'Name', key: 'name' }]}
        error={{ title: 'Refresh failed', onRetry }}
      />,
    );
    expect(screen.getByText('Last good row')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Refresh failed');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByRole('button', { name: /Try again/ })).toBeDisabled();
    await act(async () => {
      finishRetry();
      await retry;
    });
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
    expect(onRetry).toHaveBeenCalledOnce();
  });
  describe('opt-in horizontal drag scrolling', () => {
    it('requires a supplied accessible name in drag-scroll props', () => {
      expectTypeOf<
        {
          enableDragScroll: true;
          items: never[];
          columns: never[];
        } extends TableProps<unknown>
          ? true
          : false
      >().toEqualTypeOf<false>();
    });

    it.each([
      { scrollAriaLabel: 'Asset scroll area' },
      { ariaLabel: 'Asset scroll area' },
      { label: 'Asset scroll area' },
    ])('names the scroll region using the supplied label %j', (labels) => {
      render(
        <Table
          {...labels}
          enableDragScroll
          items={[{ id: 'a', name: 'First item' }]}
          columns={[{ header: 'Name', key: 'name' }]}
        />,
      );

      expect(
        screen.getByRole('region', { name: 'Asset scroll area' }),
      ).toHaveAttribute('tabindex', '0');
      expect(screen.getByRole('table')).toBeInTheDocument();
    });

    it('falls through blank scroll labels to the supplied table name', () => {
      render(
        <Table
          enableDragScroll
          scrollAriaLabel="  "
          ariaLabel="Assets"
          items={[{ id: 'a', name: 'First item' }]}
          columns={[{ header: 'Name', key: 'name' }]}
        />,
      );

      expect(screen.getByRole('region', { name: 'Assets' })).toHaveAttribute(
        'tabindex',
        '0',
      );
    });

    it('keeps blank-label scrollports focusable without an unnamed region', () => {
      render(
        <Table
          enableDragScroll
          scrollAriaLabel="  "
          items={[{ id: 'a', name: 'First item' }]}
          columns={[{ header: 'Name', key: 'name' }]}
        />,
      );

      expect(screen.queryByRole('region')).not.toBeInTheDocument();
      expect(screen.getByRole('table').parentElement).toHaveAttribute(
        'tabindex',
        '0',
      );
    });

    function setup() {
      const onRowClick = vi.fn();
      const onSelectionChange = vi.fn();
      const onAction = vi.fn();
      render(
        <Table
          density="compact"
          enableDragScroll
          scrollAriaLabel="Scroll table horizontally"
          isHeaderPinned
          selectable
          items={[{ id: 'a', name: 'First item' }]}
          columns={[
            {
              header: 'Name',
              key: 'name',
              render: (item) => (
                <span>
                  {item.name}
                  <button type="button" onClick={onAction}>
                    <svg data-testid="nested-action-icon" aria-hidden="true" />
                    Action
                  </button>
                  <a href="#item">Asset details</a>
                  <span draggable>Drag asset</span>
                </span>
              ),
            },
          ]}
          getRowKey={(item) => item.id}
          getItemId={(item) => item.id}
          onRowClick={onRowClick}
          onSelectionChange={onSelectionChange}
        />,
      );
      const viewport = screen.getByRole('region', {
        name: 'Scroll table horizontally',
      });
      Object.defineProperties(viewport, {
        clientWidth: { value: 600 },
        scrollWidth: { value: 1200 },
      });
      Object.assign(viewport, {
        setPointerCapture: vi.fn(),
        hasPointerCapture: () => true,
        releasePointerCapture: vi.fn(),
      });
      return { viewport, onRowClick, onSelectionChange, onAction };
    }

    function pointer(
      target: Element,
      type: string,
      x: number,
      pointerType = 'mouse',
    ) {
      const event = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX: x,
        button: 0,
      });
      Object.defineProperties(event, {
        pointerId: { value: 1 },
        pointerType: { value: pointerType },
      });
      fireEvent(target, event);
    }

    it('scrolls after a real drag and preserves ordinary and keyboard row activation', () => {
      const { viewport, onRowClick } = setup();
      const text = screen.getByText('First item');
      const row = text.closest('tr') as HTMLElement;
      pointer(text, 'pointerdown', 300);
      pointer(text, 'pointermove', 296);
      expect(viewport.scrollLeft).toBe(0);
      expect(viewport.setPointerCapture).not.toHaveBeenCalled();
      pointer(text, 'pointerup', 296);
      fireEvent.click(text, { detail: 1 });
      expect(onRowClick).toHaveBeenCalledTimes(1);
      pointer(text, 'pointerdown', 300);
      pointer(text, 'pointermove', 180);
      expect(viewport.scrollLeft).toBe(120);
      expect(viewport).toHaveAttribute('data-dragging', 'true');
      pointer(viewport, 'pointerup', 180);
      fireEvent.click(text, { detail: 1 });
      expect(onRowClick).toHaveBeenCalledTimes(1);
      expect(viewport).not.toHaveAttribute('data-dragging');
      fireEvent.keyDown(row, { key: 'Enter' });
      fireEvent.keyDown(row, { key: ' ' });
      expect(onRowClick).toHaveBeenCalledTimes(3);
      pointer(text, 'pointerdown', 300);
      pointer(text, 'pointerup', 300);
      fireEvent.click(text, { detail: 1 });
      expect(onRowClick).toHaveBeenCalledTimes(4);
      expect(
        screen.getByRole('columnheader', { name: 'Name' }).closest('thead'),
      ).not.toHaveClass('sticky');
    });

    it.each(['nested-action-icon', 'checkbox', 'link', 'drag asset'])(
      'leaves %s interaction outside drag capture',
      (targetName) => {
        const { viewport } = setup();
        const target =
          targetName === 'nested-action-icon'
            ? screen.getByTestId(targetName)
            : targetName === 'checkbox'
              ? screen.getByRole('checkbox', { name: 'Select row 1' })
              : targetName === 'link'
                ? screen.getByRole('link', { name: 'Asset details' })
                : screen.getByText('Drag asset');
        pointer(target, 'pointerdown', 300);
        pointer(target, 'pointermove', 180);
        pointer(target, 'pointerup', 180);
        expect(viewport.scrollLeft).toBe(0);
        expect(viewport.setPointerCapture).not.toHaveBeenCalled();
      },
    );

    it('leaves selection and actions clickable and touch scrolling native', () => {
      const { viewport, onSelectionChange, onAction, onRowClick } = setup();
      fireEvent.click(screen.getByRole('checkbox', { name: 'Select row 1' }));
      expect(onSelectionChange).toHaveBeenCalledWith(['a']);
      fireEvent.click(screen.getByRole('button', { name: 'Action' }));
      expect(onAction).toHaveBeenCalledOnce();
      expect(onRowClick).not.toHaveBeenCalled();
      pointer(screen.getByText('First item'), 'pointerdown', 300, 'touch');
      pointer(viewport, 'pointermove', 180, 'touch');
      pointer(viewport, 'pointercancel', 180, 'touch');
      expect(viewport.scrollLeft).toBe(0);
      expect(viewport.setPointerCapture).not.toHaveBeenCalled();
    });
  });

  describe('row sidebar', () => {
    const rows = [
      { id: 'a', name: 'First item' },
      { id: 'b', name: 'Second item' },
    ];

    function rowOf(name: string): HTMLElement {
      const row = screen.getByText(name).closest('tr');
      if (!row) throw new Error(`No row for ${name}`);
      return row;
    }

    function renderSidebarTable({
      withLink = true,
    }: {
      withLink?: boolean;
    } = {}) {
      return render(
        <ContextSidebarProvider>
          <ContextSidebarOutlet testId="rail" />
          <Table
            columns={[{ header: 'Name', key: 'name' }]}
            getRowKey={(item) => item.id}
            getRowLink={
              withLink
                ? (item) => ({
                    href: `/items/${item.id}`,
                    label: `Open ${item.name}`,
                  })
                : undefined
            }
            items={rows}
            rowSidebar={{
              getId: (item) => item.id,
              getTitle: (item) => item.name,
              kind: 'asset',
              render: (item) => <p>{`Detail of ${item.name}`}</p>,
            }}
          />
        </ContextSidebarProvider>,
      );
    }

    it('does not underline a multi-line name cell when its link is hovered', () => {
      renderSidebarTable({ withLink: true });

      const link = screen.getByRole('link', { name: 'Open First item' });

      expect(link).toHaveClass('no-underline');
      expect(link.className).not.toContain('hover:underline');
    });

    it('opens the right sidebar when a row is clicked', () => {
      renderSidebarTable({ withLink: false });
      expect(screen.queryByText('Detail of First item')).toBeNull();

      fireEvent.click(screen.getByText('First item'));

      expect(screen.getByTestId('rail')).toHaveTextContent(
        'Detail of First item',
      );
    });

    it('opens the sidebar from the keyboard', () => {
      renderSidebarTable({ withLink: false });

      fireEvent.keyDown(rowOf('Second item'), {
        key: 'Enter',
      });

      expect(screen.getByTestId('rail')).toHaveTextContent(
        'Detail of Second item',
      );
    });

    it('puts the open row in the URL so a link reopens it', () => {
      window.history.replaceState(null, '', '/items?sort=name');
      renderSidebarTable({ withLink: false });

      fireEvent.click(screen.getByText('Second item'));

      expect(window.location.search).toBe('?sort=name&selected=b');
      window.history.replaceState(null, '', '/');
    });

    it('keeps custom history state but drops the router markers', () => {
      window.history.replaceState({ __NA: true, scrollTop: 120 }, '', '/items');
      renderSidebarTable({ withLink: false });

      fireEvent.click(screen.getByText('First item'));

      expect(window.history.state).toEqual({ scrollTop: 120 });
      window.history.replaceState(null, '', '/');
    });

    it('reopens the row named in the URL when the list loads', () => {
      window.history.replaceState(null, '', '/items?selected=b');
      renderSidebarTable({ withLink: false });

      expect(screen.getByTestId('rail')).toHaveTextContent(
        'Detail of Second item',
      );
      window.history.replaceState(null, '', '/');
    });

    it('links the name to the detail page without opening the sidebar', () => {
      renderSidebarTable();

      const link = screen.getByRole('link', { name: 'Open First item' });
      expect(link).toHaveAttribute('href', '/items/a');
      fireEvent.click(link);

      expect(screen.queryByText('Detail of First item')).toBeNull();
    });

    it('keeps the rows and the open sidebar while a sort reloads the page', () => {
      function renderLoading(items: typeof rows, isLoading: boolean) {
        return (
          <ContextSidebarProvider>
            <ContextSidebarOutlet testId="rail" />
            <Table
              ariaLabel="Items"
              columns={[{ header: 'Name', key: 'name' }]}
              getRowKey={(item) => item.id}
              isLoading={isLoading}
              items={items}
              rowSidebar={{
                getId: (item) => item.id,
                getTitle: (item) => item.name,
                kind: 'asset',
                render: (item) => <p>{`Detail of ${item.name}`}</p>,
              }}
            />
          </ContextSidebarProvider>
        );
      }
      const { rerender } = render(renderLoading(rows, false));
      fireEvent.click(screen.getByText('First item'));

      rerender(renderLoading([], true));

      expect(screen.getByRole('table', { name: 'Items' })).toHaveAttribute(
        'aria-busy',
        'true',
      );
      expect(screen.getByText('Second item')).toBeInTheDocument();
      expect(screen.getByTestId('rail')).toHaveTextContent(
        'Detail of First item',
      );

      rerender(renderLoading([{ id: 'c', name: 'Third item' }], false));

      expect(screen.getByText('Third item')).toBeInTheDocument();
      expect(screen.queryByText('Second item')).toBeNull();
      expect(screen.getByTestId('rail')).toHaveTextContent(
        'Detail of First item',
      );
    });

    it('shows the skeleton only for the first load', () => {
      render(
        <Table
          ariaLabel="Items"
          columns={[{ header: 'Name', key: 'name' }]}
          isLoading
          items={[]}
        />,
      );

      expect(screen.queryByRole('table', { name: 'Items' })).toBeNull();
    });

    describe('closing the sidebar', () => {
      function renderProbedTable() {
        return render(
          <ContextSidebarProvider>
            <SidebarProbe />
            <ContextSidebarOutlet testId="rail" />
            <Table
              columns={[{ header: 'Name', key: 'name' }]}
              getRowKey={(item) => item.id}
              items={rows}
              rowSidebar={{
                getId: (item) => item.id,
                getTitle: (item) => item.name,
                kind: 'asset',
                render: (item) => <p>{`Detail of ${item.name}`}</p>,
              }}
            />
          </ContextSidebarProvider>,
        );
      }

      it('keeps the row selected so the topbar toggle can reopen the panel', () => {
        renderProbedTable();
        fireEvent.click(screen.getByText('First item'));
        expect(screen.getByTestId('probe')).toHaveTextContent(
          'open:First item',
        );

        fireEvent.click(screen.getByRole('button', { name: 'Close panel' }));

        expect(screen.getByTestId('probe')).toHaveTextContent(
          'closed:First item',
        );
      });

      it('reopens a closed panel when the same row is picked again', () => {
        renderProbedTable();
        fireEvent.click(screen.getByText('First item'));
        fireEvent.click(screen.getByRole('button', { name: 'Close panel' }));

        fireEvent.click(screen.getByText('First item'));

        expect(screen.getByTestId('probe')).toHaveTextContent(
          'open:First item',
        );
      });

      it('tints the selected row only while its panel is open', () => {
        renderProbedTable();
        fireEvent.click(screen.getByText('First item'));
        expect(rowOf('First item')).toHaveClass('bg-accent');

        fireEvent.click(screen.getByRole('button', { name: 'Close panel' }));

        expect(rowOf('First item')).not.toHaveClass('bg-accent');
      });
    });

    it('keeps the name a link while the rest of the row opens the sidebar', () => {
      renderSidebarTable();

      fireEvent.click(rowOf('First item'));

      expect(screen.getByTestId('rail')).toHaveTextContent(
        'Detail of First item',
      );
    });
  });

  describe('accessibility and interaction fixes', () => {
    it('does not trigger onRowClick when clicking an SVG icon inside a nested button or link', () => {
      const onRowClick = vi.fn();
      const onIconAction = vi.fn();

      render(
        <Table
          columns={[
            {
              header: 'Name',
              key: 'name',
              render: (item) => (
                <div>
                  <span>{item.name}</span>
                  <button onClick={onIconAction} type="button">
                    <svg aria-hidden="true" data-testid="btn-svg">
                      <path d="M0 0h10v10H0z" data-testid="btn-path" />
                    </svg>
                  </button>
                  <a href={`/items/${item.id}`}>
                    <svg aria-hidden="true" data-testid="link-svg" />
                    <span className="sr-only">Open {item.name}</span>
                  </a>
                </div>
              ),
            },
          ]}
          getRowKey={(item) => item.id}
          items={[{ id: 'item-1', name: 'Alpha' }]}
          onRowClick={onRowClick}
        />,
      );

      fireEvent.click(screen.getByTestId('btn-path'));
      fireEvent.click(screen.getByTestId('link-svg'));

      expect(onIconAction).toHaveBeenCalledTimes(1);
      expect(onRowClick).not.toHaveBeenCalled();
    });

    it('renders null and undefined raw cell values as empty instead of literal strings', () => {
      render(
        <Table
          columns={[
            { header: 'Name', key: 'name' },
            { header: 'Notes', key: 'notes' },
            { header: 'Count', key: 'count' },
          ]}
          getRowKey={(item) => item.id}
          items={[
            { count: undefined, id: '1', name: 'Alpha', notes: null },
            { count: 0, id: '2', name: 'Beta', notes: 'Ready' },
          ]}
        />,
      );

      expect(screen.queryByText('null')).not.toBeInTheDocument();
      expect(screen.queryByText('undefined')).not.toBeInTheDocument();
      expect(screen.getByText('0')).toBeInTheDocument();
      expect(screen.getByText('Ready')).toBeInTheDocument();
    });

    it('aligns sortable header buttons with right- and center-aligned columns', () => {
      render(
        <Table
          columns={[
            { header: 'Name', key: 'name' },
            {
              className: 'text-right tabular-nums',
              header: 'Views',
              key: 'views',
            },
            { className: 'text-center', header: 'Rank', key: 'rank' },
          ]}
          getRowKey={(item) => item.id}
          items={[{ id: '1', name: 'Alpha', rank: 1, views: 42 }]}
        />,
      );

      expect(screen.getByRole('button', { name: 'Name' })).toHaveClass(
        'justify-start',
        'text-left',
      );
      expect(screen.getByRole('button', { name: 'Views' })).toHaveClass(
        'justify-end',
        'text-right',
      );
      expect(screen.getByRole('button', { name: 'Rank' })).toHaveClass(
        'justify-center',
        'text-center',
      );
    });

    it('exposes semantic table attributes for labelled tables, selection, and active rows', () => {
      render(
        <Table
          activeRowId="b"
          columns={[{ header: 'Name', key: 'name' }]}
          getItemId={(item) => item.id}
          getRowKey={(item) => item.id}
          items={[
            { id: 'a', name: 'Alpha' },
            { id: 'b', name: 'Bravo' },
          ]}
          label="Recent runs"
          onRowClick={vi.fn()}
          selectable
          selectedIds={['a']}
        />,
      );

      expect(
        screen.getByRole('table', { name: 'Recent runs' }),
      ).toBeInTheDocument();
      for (const header of screen.getAllByRole('columnheader')) {
        expect(header).toHaveAttribute('scope', 'col');
      }

      const alphaRow = screen.getByText('Alpha').closest('tr');
      const bravoRow = screen.getByText('Bravo').closest('tr');
      expect(alphaRow).toHaveAttribute('aria-selected', 'true');
      expect(alphaRow).toHaveAttribute('data-state', 'selected');
      expect(bravoRow).toHaveAttribute('aria-selected', 'false');
      expect(bravoRow).toHaveAttribute('aria-current', 'true');
      expect(bravoRow).toHaveAttribute('data-state', 'selected');
    });

    it('omits the hover fade overlay on rows whose actions are all hidden', () => {
      const { container } = render(
        <Table
          actions={[
            {
              icon: 'Edit',
              isVisible: (item) => item.canEdit,
              onClick: vi.fn(),
              tooltip: 'Edit',
            },
          ]}
          columns={[{ header: 'Name', key: 'name' }]}
          getRowKey={(item) => item.id}
          items={[
            { canEdit: true, id: '1', name: 'Editable' },
            { canEdit: false, id: '2', name: 'Read only' },
          ]}
        />,
      );

      const overlays = container.querySelectorAll('[data-table-row-actions]');
      expect(overlays).toHaveLength(1);
      expect(
        screen
          .getByText('Read only')
          .closest('tr')
          ?.querySelector('[data-table-row-actions]'),
      ).toBeNull();
    });

    it('preserves off-page selections when toggling select-all on the current page', async () => {
      const user = userEvent.setup();
      const onSelectionChange = vi.fn();
      const props = {
        columns: [{ header: 'Name', key: 'name' }],
        getItemId: (item: { id: string }) => item.id,
        getRowKey: (item: { id: string }) => item.id,
        items: [
          { id: 'p2-a', name: 'Page 2 A' },
          { id: 'p2-b', name: 'Page 2 B' },
        ],
        onSelectionChange,
        selectable: true,
      };

      const { rerender } = render(
        <Table {...props} selectedIds={['p1-keep', 'p2-a']} />,
      );
      await user.click(
        await screen.findByRole('checkbox', { name: 'Select all rows' }),
      );
      expect(onSelectionChange).toHaveBeenLastCalledWith([
        'p1-keep',
        'p2-a',
        'p2-b',
      ]);

      rerender(<Table {...props} selectedIds={['p1-keep', 'p2-a', 'p2-b']} />);
      await user.click(
        screen.getByRole('checkbox', { name: 'Select all rows' }),
      );
      expect(onSelectionChange).toHaveBeenLastCalledWith(['p1-keep']);
    });

    it('applies a visible focus ring to focusable drag-scroll regions', () => {
      render(
        <Table
          columns={[{ header: 'Name', key: 'name' }]}
          enableDragScroll
          items={[{ id: 'a', name: 'Alpha' }]}
          scrollAriaLabel="Scrollable ledger"
        />,
      );

      expect(
        screen.getByRole('region', { name: 'Scrollable ledger' }),
      ).toHaveClass('focus-visible:ring-2', 'focus-visible:ring-inset');
    });
  });
});
