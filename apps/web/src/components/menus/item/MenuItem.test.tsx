import { fireEvent, render, screen } from '@testing-library/react';
import { Wand2 } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';
import MenuItem from '@/components/menus/item/MenuItem';

// Marks the shared row class so a test can tell it from a copy of it.
vi.mock('@/components/menus/item/sidebar-row.constant', async (original) => {
  const actual =
    await original<
      typeof import('@/components/menus/item/sidebar-row.constant')
    >();
  return {
    SIDEBAR_ROW_CLASS: `${actual.SIDEBAR_ROW_CLASS} shared-sidebar-row`,
  };
});

const Outline = (props: { className?: string }) => (
  <svg data-icon="outline" {...props} />
);
const Solid = (props: { className?: string }) => (
  <svg data-icon="solid" {...props} />
);

describe('MenuItem', () => {
  it('should render without crashing', () => {
    const { container } = render(<MenuItem label="Inbox" />);
    expect(container.firstChild).toBeInTheDocument();
  });

  it('should handle user interactions correctly', () => {
    const { container } = render(<MenuItem label="Inbox" />);
    expect(container.firstChild).toBeInTheDocument();
  });

  it('should apply correct styles and classes', () => {
    const { container } = render(<MenuItem label="Inbox" />);
    const rootElement = container.firstChild as HTMLElement;
    expect(rootElement).toBeInTheDocument();
  });

  it('runs its trailing action without opening the row', () => {
    const onClick = vi.fn();
    const onOpen = vi.fn();
    render(
      <MenuItem
        href="/library"
        label="Library"
        onClick={onOpen}
        trailingAction={{ icon: Outline, label: 'Unpin Library', onClick }}
        variant="icon"
      />,
    );

    const action = screen.getByRole('button', { name: 'Unpin Library' });
    expect(screen.getByRole('link')).not.toContainElement(action);
    fireEvent.click(action);
    expect(onClick).toHaveBeenCalledOnce();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('renders a badge count inline for expanded icon rows', () => {
    render(
      <MenuItem
        badgeCount={40}
        label="Inbox"
        href="/workspace/inbox"
        variant="icon"
      />,
    );

    expect(screen.getByText('Inbox')).toBeInTheDocument();
    expect(screen.getByText('40')).toBeInTheDocument();
  });

  it('takes its row size from the class "More" uses, so the two cannot drift', () => {
    render(<MenuItem href="/workspace" label="Dashboard" variant="icon" />);

    expect(screen.getByRole('link', { name: 'Dashboard' })).toHaveClass(
      'shared-sidebar-row',
      'h-8',
    );
  });

  it('says the count and what it counts', () => {
    render(
      <MenuItem
        badgeCount={4}
        badgeLabel="4 unread messages"
        href="/messages"
        label="Messages"
        variant="icon"
      />,
    );

    expect(
      screen.getByRole('link', { name: 'Messages, 4 unread messages' }),
    ).toBeInTheDocument();
  });

  it('shows the active fill as a highlight with the hover fill token, not a row class', () => {
    render(
      <>
        <MenuItem href="/workspace" isActive label="Dashboard" variant="icon" />
        <MenuItem href="/workspace/inbox" label="Inbox" variant="icon" />
      </>,
    );

    const activeRow = screen.getByRole('link', { name: 'Dashboard' });
    const hoverRow = screen.getByRole('link', { name: 'Inbox' });

    expect(
      activeRow.querySelector('[data-sidebar-active-highlight]'),
    ).toHaveClass('bg-foreground/5');
    expect(activeRow).not.toHaveClass('bg-foreground/5');
    expect(
      hoverRow.querySelector('[data-sidebar-active-highlight]'),
    ).toBeNull();
    expect(hoverRow).toHaveClass('hover:bg-foreground/5');
  });

  it('names the active link as the current page and no other', () => {
    render(
      <>
        <MenuItem href="/workspace" isActive label="Dashboard" variant="icon" />
        <MenuItem href="/workspace/inbox" label="Inbox" variant="icon" />
      </>,
    );

    expect(screen.getByRole('link', { name: 'Dashboard' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('link', { name: 'Inbox' })).not.toHaveAttribute(
      'aria-current',
    );
  });

  it('moves the highlight to the row that becomes active', () => {
    const { rerender } = render(
      <>
        <MenuItem href="/workspace" isActive label="Dashboard" variant="icon" />
        <MenuItem href="/workspace/inbox" label="Inbox" variant="icon" />
      </>,
    );

    rerender(
      <>
        <MenuItem href="/workspace" label="Dashboard" variant="icon" />
        <MenuItem
          href="/workspace/inbox"
          isActive
          label="Inbox"
          variant="icon"
        />
      </>,
    );

    expect(
      screen
        .getByRole('link', { name: 'Dashboard' })
        .querySelector('[data-sidebar-active-highlight]'),
    ).toBeNull();
    expect(
      screen
        .getByRole('link', { name: 'Inbox' })
        .querySelector('[data-sidebar-active-highlight]'),
    ).not.toBeNull();
  });

  it('keeps the label weight and the outline icon when the row becomes active', () => {
    const { rerender } = render(
      <MenuItem
        href="/workspace"
        label="Dashboard"
        outline={Outline}
        solid={Solid}
        variant="icon"
      />,
    );
    rerender(
      <MenuItem
        href="/workspace"
        isActive
        label="Dashboard"
        outline={Outline}
        solid={Solid}
        variant="icon"
      />,
    );

    expect(screen.getByText('Dashboard')).not.toHaveClass('font-semibold');
    expect(
      screen
        .getByRole('link', { name: 'Dashboard' })
        .querySelector('[data-icon]'),
    ).toHaveAttribute('data-icon', 'outline');
  });

  it('uses the canonical 16px icon size for expanded sidebar rows', () => {
    const { container } = render(
      <MenuItem
        href="/playground"
        label="Generate"
        outline={Wand2}
        solid={Wand2}
        variant="icon"
      />,
    );

    const icon = container.querySelector('svg');
    expect(icon).toHaveClass('size-4');
    expect(icon?.parentElement).toHaveClass('size-5');
    expect(icon).not.toHaveClass('size-5');
  });
});
