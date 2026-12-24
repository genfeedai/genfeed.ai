// @vitest-environment jsdom
import type { SwitcherDropdownItem } from '@genfeedai/props/ui/menus/switcher-dropdown.props';
import { fireEvent, render, screen, within } from '@testing-library/react';
import SwitcherDropdown from '@ui/menus/switcher-dropdown/SwitcherDropdown';
import { Settings } from 'lucide-react';

import { beforeEach, describe, expect, it, vi } from 'vitest';

const items: SwitcherDropdownItem[] = [
  { id: '1', isActive: true, label: 'Alpha' },
  { id: '2', isActive: false, label: 'Beta' },
  { id: '3', isActive: false, label: 'Gamma' },
];

function renderDropdown(overrides = {}) {
  const defaultProps = {
    items,
    onSelect: vi.fn(),
    renderTrigger: ({ isOpen }: { isOpen: boolean; isDisabled: boolean }) => (
      <button type="button">{isOpen ? 'Close' : 'Open'}</button>
    ),
    ...overrides,
  };

  return {
    ...render(<SwitcherDropdown {...defaultProps} />),
    props: defaultProps,
  };
}

describe('SwitcherDropdown', () => {
  beforeEach(() => {
    class MockResizeObserver {
      disconnect = vi.fn();
      observe = vi.fn();
      unobserve = vi.fn();
    }

    globalThis.ResizeObserver =
      MockResizeObserver as unknown as typeof ResizeObserver;

    // cmdk calls scrollIntoView on the highlighted item; jsdom lacks it.
    Element.prototype.scrollIntoView = vi.fn();
  });

  it('renders the trigger', () => {
    renderDropdown();
    expect(screen.getByText('Open')).toBeInTheDocument();
  });

  it('opens dropdown on trigger click', () => {
    renderDropdown();
    fireEvent.click(screen.getByText('Open'));
    expect(screen.getByText('Alpha')).toBeInTheDocument();
    expect(screen.getByText('Beta')).toBeInTheDocument();
    expect(screen.getByText('Gamma')).toBeInTheDocument();
  });

  it('calls onSelect when clicking a non-active item', () => {
    const onSelect = vi.fn();
    renderDropdown({ onSelect });
    fireEvent.click(screen.getByText('Open'));
    fireEvent.click(screen.getByText('Beta'));
    expect(onSelect).toHaveBeenCalledWith('2', undefined, undefined);
  });

  it('does not call onSelect for active item', () => {
    const onSelect = vi.fn();
    renderDropdown({ onSelect });
    fireEvent.click(screen.getByText('Open'));
    fireEvent.click(screen.getByText('Alpha'));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('exposes listbox/option roles and marks the active row with aria-current', () => {
    renderDropdown();
    fireEvent.click(screen.getByText('Open'));

    // cmdk renders a listbox of options (was a plain list of buttons before).
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(3);

    // Active stays selectable (so cmdk keyboard cursor can rest on it) and
    // shows the check — never a disabled skip that lights the next brand.
    const activeOption = options.find((option) =>
      option.textContent?.includes('Alpha'),
    );
    expect(activeOption).toHaveAttribute('aria-current', 'true');
    expect(activeOption).not.toHaveAttribute('aria-disabled', 'true');
    expect(activeOption?.querySelector('svg')).not.toBeNull();
  });

  it('renders item fallback avatars as square marks', () => {
    renderDropdown();
    fireEvent.click(screen.getByText('Open'));

    const avatar = screen
      .getAllByRole('option')[0]
      ?.querySelector('[data-shape]');

    expect(avatar).toHaveAttribute('data-shape', 'square');
  });

  it('selects the highlighted item via arrow-down + Enter (cmdk keyboard nav)', () => {
    const onSelect = vi.fn();
    renderDropdown({ hasSearch: true, onSelect });
    fireEvent.click(screen.getByText('Open'));

    const input = screen.getByPlaceholderText('Search…');
    // Cursor starts on active Alpha. ArrowDown → Beta; Enter selects Beta.
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith('2', undefined, undefined);
  });

  it('does not re-fire onSelect when confirming the already-active item', () => {
    const onSelect = vi.fn();
    renderDropdown({ hasSearch: true, onSelect });
    fireEvent.click(screen.getByText('Open'));

    const input = screen.getByPlaceholderText('Search…');
    // Cursor starts on active Alpha; Enter should only close.
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onSelect).not.toHaveBeenCalled();
  });

  it('calls onOpenChange when opening', () => {
    const onOpenChange = vi.fn();
    renderDropdown({ onOpenChange });
    fireEvent.click(screen.getByText('Open'));
    expect(onOpenChange).toHaveBeenCalledWith(true);
  });

  it('titles each list, with its own icons, and says which list was picked from', () => {
    const onAction = vi.fn();
    const onSelect = vi.fn();
    renderDropdown({
      hasSearch: true,
      items: undefined,
      onSelect,
      sections: [
        {
          id: 'organizations',
          items: [{ id: 'o1', isActive: true, label: 'Acme' }],
          label: 'Organization',
        },
        {
          actions: [{ ariaLabel: 'New brand', icon: Settings, onAction }],
          id: 'brands',
          items: [
            { id: 'b1', isActive: false, label: 'Zebra' },
            { id: 'b2', isActive: false, label: 'Anchor' },
          ],
          label: 'Brands',
        },
      ],
    });
    fireEvent.click(screen.getByText('Open'));

    const brands = screen.getByRole('group', { name: 'Brands' });
    expect(
      within(brands)
        .getAllByRole('option')
        .map((option) => option.getAttribute('data-value')),
    ).toEqual(['b2', 'b1']);

    // A search shows only the lists it reaches.
    fireEvent.change(screen.getByPlaceholderText('Search…'), {
      target: { value: 'zeb' },
    });
    expect(screen.queryByRole('group', { name: 'Organization' })).toBeNull();
    fireEvent.click(screen.getByText('Zebra'));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('b1', 'brands', undefined);

    fireEvent.click(screen.getByText('Open'));
    fireEvent.click(screen.getByRole('button', { name: 'New brand' }));
    expect(onAction).toHaveBeenCalledOnce();
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  describe('nested rows', () => {
    const row = (name: string) =>
      screen.queryByRole('option', { name: new RegExp(`${name}$`) });
    const openNested = (onSelect = vi.fn()) => {
      renderDropdown({
        hasSearch: true,
        items: undefined,
        onSelect,
        sections: [
          {
            id: 'organizations',
            items: [
              {
                childActions: [
                  { ariaLabel: 'New brand', icon: Settings, onAction: vi.fn() },
                ],
                children: [
                  {
                    id: 'o1:all',
                    isActive: false,
                    isPinned: true,
                    label: 'All brands',
                  },
                  { id: 'b1', isActive: true, label: 'Moonrise' },
                ],
                id: 'o1',
                isActive: true,
                label: 'Acme',
              },
              {
                children: [{ id: 'b2', isActive: false, label: 'Zebra' }],
                id: 'o2',
                isActive: false,
                label: 'Bravo',
              },
            ],
            label: 'Organizations',
          },
        ],
      });
      fireEvent.click(screen.getByText('Open'));
      return onSelect;
    };
    const search = (value: string) =>
      fireEvent.change(screen.getByPlaceholderText('Search…'), {
        target: { value },
      });

    it('opens on the row in use, and closes it when another opens', () => {
      const onSelect = openNested();
      expect(row('Moonrise')).toHaveAttribute('aria-current', 'true');
      expect(row('Zebra')).toBeNull();

      fireEvent.click(row('Bravo') as HTMLElement);
      expect(row('Moonrise')).toBeNull();
      expect(row('New brand')).toBeNull();
      expect(row('Bravo')).toHaveAttribute('aria-expanded', 'true');
      expect(onSelect).not.toHaveBeenCalled();

      fireEvent.click(row('Zebra') as HTMLElement);
      expect(onSelect).toHaveBeenCalledExactlyOnceWith(
        'b2',
        'organizations',
        'o2',
      );
    });

    it('closes the open row when it is clicked again', () => {
      openNested();
      fireEvent.click(row('Acme') as HTMLElement);
      expect(row('Moonrise')).toBeNull();
    });

    it('finds nested rows of closed ones, and Enter picks the match', () => {
      const onSelect = openNested();
      search('zeb');

      expect(row('Acme')).toBeNull();
      expect(row('Bravo')).toHaveAttribute('aria-disabled', 'true');
      expect(row('Zebra')).toBeInTheDocument();
      fireEvent.keyDown(screen.getByPlaceholderText('Search…'), {
        key: 'Enter',
      });
      expect(onSelect).toHaveBeenCalledExactlyOnceWith(
        'b2',
        'organizations',
        'o2',
      );
    });

    it('shows everything under a row whose own name matches', () => {
      openNested();
      search('acme');
      expect(row('All brands')).toBeInTheDocument();
      expect(row('Moonrise')).toBeInTheDocument();
      expect(row('Bravo')).toBeNull();

      search('all brands');
      expect(screen.queryAllByRole('option')).toHaveLength(0);
    });
  });

  it('lets Enter press an icon instead of choosing the highlighted row', () => {
    const onSelect = vi.fn();
    renderDropdown({
      items: [
        {
          id: '1',
          isActive: false,
          label: 'Alpha',
          trailingActions: [
            {
              ariaLabel: 'Open Alpha settings',
              icon: Settings,
              onAction: vi.fn(),
            },
          ],
        },
      ],
      onSelect,
    });
    fireEvent.click(screen.getByText('Open'));
    const action = screen.getByRole('button', { name: 'Open Alpha settings' });
    // The list takes the focus first, so Enter right away chooses a row.
    expect(action).not.toHaveFocus();

    expect(fireEvent.keyDown(action, { key: 'Enter' })).toBe(true);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('renders per-row trailing actions without selecting the item', () => {
    const onAction = vi.fn();
    const onSelect = vi.fn();

    renderDropdown({
      items: [
        {
          id: '1',
          isActive: false,
          label: 'Alpha',
          trailingActions: [
            {
              ariaLabel: 'Open Alpha settings',
              icon: Settings,
              onAction,
            },
          ],
        },
      ],
      onSelect,
    });

    fireEvent.click(screen.getByText('Open'));
    fireEvent.click(
      screen.getByRole('button', { name: 'Open Alpha settings' }),
    );

    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('renders href trailing actions as real anchors without selecting the row', () => {
    const onSelect = vi.fn();

    renderDropdown({
      items: [
        {
          id: '1',
          isActive: false,
          label: 'Alpha',
          trailingActions: [
            {
              ariaLabel: 'Open Alpha settings',
              href: '/org/alpha/settings',
              icon: Settings,
              onAction: vi.fn(),
            },
            {
              ariaLabel: 'Open Alpha public profile',
              href: 'https://genfeed.ai/@alpha',
              icon: Settings,
              onAction: vi.fn(),
              target: '_blank',
            },
          ],
        },
      ],
      onSelect,
    });

    fireEvent.click(screen.getByText('Open'));

    const settings = screen.getByRole('link', { name: 'Open Alpha settings' });
    const profile = screen.getByRole('link', {
      name: 'Open Alpha public profile',
    });

    expect(settings).toHaveAttribute('href', '/org/alpha/settings');
    expect(settings).not.toHaveAttribute('target');
    expect(profile).toHaveAttribute('href', 'https://genfeed.ai/@alpha');
    expect(profile).toHaveAttribute('target', '_blank');
    expect(profile).toHaveAttribute('rel', 'noopener noreferrer');

    fireEvent.click(profile, { ctrlKey: true });
    fireEvent.click(settings, { metaKey: true });

    expect(onSelect).not.toHaveBeenCalled();
  });

  it('gives the active item the selected wash; inactive rows get a lighter hover wash', () => {
    renderDropdown({
      items: [
        {
          id: '1',
          isActive: true,
          label: 'Alpha',
          trailingActions: [
            {
              ariaLabel: 'Open Alpha settings',
              icon: Settings,
              onAction: vi.fn(),
            },
          ],
        },
        {
          id: '2',
          isActive: false,
          label: 'Beta',
          trailingActions: [
            {
              ariaLabel: 'Open Beta settings',
              icon: Settings,
              onAction: vi.fn(),
            },
          ],
        },
      ],
    });

    fireEvent.click(screen.getByText('Open'));

    const alphaRow = screen.getByRole('option', {
      name: /Alpha/,
    }).parentElement;
    const betaRow = screen.getByRole('option', { name: /Beta/ }).parentElement;

    // Active row: persistent selected wash + check
    expect(alphaRow).toHaveClass('bg-foreground/10');
    expect(alphaRow).not.toHaveClass('hover:bg-foreground/5');
    expect(
      screen.getByTestId('switcher-item-active-check'),
    ).toBeInTheDocument();

    // Inactive row: hover only — never the active selected wash
    expect(betaRow).toHaveClass('hover:bg-foreground/5');
    expect(betaRow).not.toHaveClass('bg-foreground/10');
    expect(screen.queryAllByTestId('switcher-item-active-check')).toHaveLength(
      1,
    );
  });

  it('shows search when hasSearch is true', () => {
    renderDropdown({ hasSearch: true, searchPlaceholder: 'Find…' });
    fireEvent.click(screen.getByText('Open'));
    expect(screen.getByPlaceholderText('Find…')).toBeInTheDocument();
  });

  it('hides search when hasSearch is false', () => {
    renderDropdown({ hasSearch: false });
    fireEvent.click(screen.getByText('Open'));
    expect(screen.queryByPlaceholderText('Search…')).not.toBeInTheDocument();
  });

  it('filters items by search term', () => {
    renderDropdown({ hasSearch: true });
    fireEvent.click(screen.getByText('Open'));
    const input = screen.getByPlaceholderText('Search…');
    fireEvent.change(input, { target: { value: 'bet' } });
    expect(screen.getByText('Beta')).toBeInTheDocument();
    expect(screen.queryByText('Alpha')).not.toBeInTheDocument();
    expect(screen.queryByText('Gamma')).not.toBeInTheDocument();
  });

  it('shows loading state when there are no items', () => {
    renderDropdown({ items: [] });
    fireEvent.click(screen.getByText('Open'));
    expect(screen.getByText('Loading…')).toBeInTheDocument();
  });

  it('shows an explicit empty message after loading completes', () => {
    renderDropdown({
      emptyMessage: 'No organizations',
      isLoading: false,
      items: [],
    });
    fireEvent.click(screen.getByText('Open'));
    expect(screen.getByText('No organizations')).toBeInTheDocument();
  });

  it('disables interaction when isDisabled', () => {
    const onSelect = vi.fn();
    renderDropdown({ isDisabled: true, onSelect });
    fireEvent.click(screen.getByText('Open'));
    // Dropdown should not open when disabled
    expect(screen.queryByText('Alpha')).not.toBeInTheDocument();
  });

  it('keeps pinned items above alphabetically sorted rows', () => {
    renderDropdown({
      items: [
        { id: 'acme', isActive: true, label: 'Acme' },
        {
          id: 'all',
          isActive: false,
          isPinned: true,
          label: 'All organizations',
        },
        { id: 'beta', isActive: false, label: 'Beta' },
      ],
    });
    fireEvent.click(screen.getByText('Open'));

    const optionIds = screen
      .getAllByRole('option')
      .map((option) => option.getAttribute('data-value'));
    expect(optionIds).toEqual(['all', 'acme', 'beta']);
  });
});
