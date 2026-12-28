import '@testing-library/jest-dom/vitest';
import type { FilterMenuFacet } from '@genfeedai/props/ui/forms/filter-menu.props';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { accountFilterOption } from '../../display/connected-account/account-filter-option';
import FilterMenu from './FilterMenu';

const { useTranslationsMock } = vi.hoisted(() => ({
  useTranslationsMock: vi.fn(),
}));

vi.mock('next-intl', () => ({ useTranslations: useTranslationsMock }));

const OPTIONS = [
  { label: 'Image', value: 'image' },
  { label: 'Video', value: 'video' },
];

function renderMenu(facets: FilterMenuFacet[], onClear = vi.fn()) {
  render(
    <FilterMenu
      allLabel="All"
      clearLabel="Clear filters"
      facets={facets}
      getActiveCountLabel={(count) => `${count} active`}
      label="Filters"
      onClear={onClear}
    />,
  );
  return onClear;
}

async function openFacet(
  user: ReturnType<typeof userEvent.setup>,
  name: RegExp,
) {
  await user.click(screen.getByRole('button', { name: /^Filters/ }));
  screen.getByRole('menuitem', { name }).focus();
  await user.keyboard('{ArrowRight}');
}

describe('FilterMenu', () => {
  it.each([
    { role: 'menuitemradio', selection: 'single' },
    { role: 'menuitemcheckbox', selection: 'multiple' },
  ] as const)(
    'tells two accounts with one handle apart by name in a $selection list',
    async ({ role, selection }) => {
      const user = userEvent.setup();
      const shared = {
        key: 'account',
        label: 'Account',
        onChange: vi.fn(),
        options: [
          accountFilterOption({ handle: 'acme', platform: 'instagram' }, 'one'),
          accountFilterOption({ handle: 'acme', platform: 'tiktok' }, 'two'),
        ],
      };
      renderMenu([
        selection === 'single'
          ? { ...shared, selection, value: '' }
          : { ...shared, selection, values: [] },
      ]);
      await openFacet(user, /^Account/);

      expect(
        await screen.findByRole(role, { name: '@acme Instagram' }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole(role, { name: '@acme TikTok' }),
      ).toBeInTheDocument();
    },
  );

  it('keeps its name when it is only an icon', () => {
    render(
      <FilterMenu
        allLabel="All"
        clearLabel="Clear filters"
        facets={[
          {
            key: 'category',
            label: 'Category',
            onChange: vi.fn(),
            options: OPTIONS,
            selection: 'multiple',
            values: [],
          },
        ]}
        getActiveCountLabel={(count) => `${count} active`}
        isIconOnly
        label="Filters"
        onClear={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: 'Filters' })).toBeVisible();
    expect(screen.getByText('Filters')).toHaveClass('sr-only');
  });

  it('adds and removes values of a multiple facet and keeps the menu open', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderMenu([
      {
        key: 'category',
        label: 'Category',
        onChange,
        options: OPTIONS,
        selection: 'multiple',
        values: ['image'],
      },
    ]);
    await openFacet(user, /Category/);
    await user.click(
      await screen.findByRole('menuitemcheckbox', { name: 'Video' }),
    );
    expect(onChange).toHaveBeenLastCalledWith(['image', 'video']);
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Image' }));
    expect(onChange).toHaveBeenLastCalledWith([]);
    expect(
      screen.getByRole('menuitemcheckbox', { name: 'Video' }),
    ).toBeVisible();
  });

  it('shows an option count as a badge instead of in the label', async () => {
    const user = userEvent.setup();
    renderMenu([
      {
        defaultValue: 'all',
        key: 'status',
        label: 'Status',
        onChange: vi.fn(),
        options: [
          { label: 'All', value: 'all' },
          { count: 32, label: 'Unsorted', value: 'unsorted' },
        ],
        selection: 'single',
        value: 'all',
      },
    ]);
    await openFacet(user, /Status/);
    const unsorted = await screen.findByRole('menuitemradio', {
      name: /^Unsorted\s*32$/,
    });
    expect(unsorted).toHaveTextContent(/^Unsorted32$/);
    // The check takes the badge's place once the row is selected.
    expect(screen.getByText('32')).toHaveClass(
      'tabular-nums',
      'group-data-[state=checked]:hidden',
    );
    expect(screen.getByRole('menuitemradio', { name: 'All' })).toBeVisible();
  });

  it('shows user-authored option text as typed', async () => {
    const user = userEvent.setup();
    renderMenu([
      {
        key: 'tags',
        label: 'Tags',
        onChange: vi.fn(),
        options: [
          { isLiteral: true, label: 'spring sale', value: 'spring' },
          { label: 'Image', value: 'image' },
        ],
        selection: 'multiple',
        values: [],
      },
    ]);
    await openFacet(user, /Tags/);
    expect(
      await screen.findByRole('menuitemcheckbox', { name: 'spring sale' }),
    ).toHaveClass('normal-case');
    expect(
      screen.getByRole('menuitemcheckbox', { name: 'Image' }),
    ).not.toHaveClass('normal-case');
  });

  it('reports the chosen value of a single facet', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderMenu([
      {
        defaultValue: 'image',
        key: 'sort',
        label: 'Sort',
        onChange,
        options: OPTIONS,
        selection: 'single',
        value: 'image',
      },
    ]);
    await openFacet(user, /Sort/);
    await user.click(
      await screen.findByRole('menuitemradio', { name: 'Video' }),
    );
    expect(onChange).toHaveBeenCalledWith('video');
  });

  it('counts only non-default selections and clears them', async () => {
    const user = userEvent.setup();
    const onClear = renderMenu([
      {
        key: 'category',
        label: 'Category',
        onChange: vi.fn(),
        options: OPTIONS,
        selection: 'multiple',
        values: ['image', 'video'],
      },
      {
        defaultValue: 'image',
        key: 'sort',
        label: 'Sort',
        onChange: vi.fn(),
        options: OPTIONS,
        selection: 'single',
        value: 'image',
      },
    ]);
    expect(screen.getByRole('button', { name: /^Filters/ })).toHaveTextContent(
      'Filters22 active',
    );
    await user.click(screen.getByRole('button', { name: /^Filters/ }));
    await user.click(screen.getByRole('menuitem', { name: 'Clear filters' }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('hides clear when nothing is selected', async () => {
    const user = userEvent.setup();
    renderMenu([
      {
        key: 'category',
        label: 'Category',
        onChange: vi.fn(),
        options: OPTIONS,
        selection: 'multiple',
        values: [],
      },
    ]);
    await user.click(screen.getByRole('button', { name: /^Filters/ }));
    expect(
      screen.queryByRole('menuitem', { name: 'Clear filters' }),
    ).not.toBeInTheDocument();
  });

  it('disables unselected options at the selection limit', async () => {
    const user = userEvent.setup();
    renderMenu([
      {
        key: 'tags',
        label: 'Tags',
        maxSelected: 1,
        maxSelectedMessage: 'Up to 1 tag',
        onChange: vi.fn(),
        options: OPTIONS,
        selection: 'multiple',
        values: ['image'],
      },
    ]);
    await openFacet(user, /Tags/);
    expect(
      await screen.findByRole('menuitemcheckbox', { name: 'Video' }),
    ).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByText('Up to 1 tag')).toBeVisible();
  });

  it('searches long lists without dropping selected options', async () => {
    const user = userEvent.setup();
    const options = Array.from({ length: 10 }, (_, index) => ({
      label: `Tag ${index}`,
      value: `tag-${index}`,
    }));
    renderMenu([
      {
        key: 'tags',
        label: 'Tags',
        onChange: vi.fn(),
        options,
        searchPlaceholder: 'Search tags',
        selection: 'multiple',
        values: ['tag-9'],
      },
    ]);
    await openFacet(user, /Tags/);
    await user.type(await screen.findByLabelText('Search tags'), 'Tag 2');
    expect(
      screen.getByRole('menuitemcheckbox', { name: 'Tag 2' }),
    ).toBeVisible();
    expect(
      screen.getByRole('menuitemcheckbox', { name: 'Tag 9' }),
    ).toBeVisible();
    expect(
      screen.queryByRole('menuitemcheckbox', { name: 'Tag 3' }),
    ).not.toBeInTheDocument();
  });
  it('counts and keeps an empty-string option that differs from the default', async () => {
    const user = userEvent.setup();
    const options = [
      { label: 'All', value: 'all' },
      { label: 'Unassigned', value: '' },
      ...Array.from({ length: 9 }, (_, index) => ({
        label: `Brand ${index}`,
        value: `brand-${index}`,
      })),
    ];
    renderMenu([
      {
        defaultValue: 'all',
        key: 'brand',
        label: 'Brand',
        onChange: vi.fn(),
        options,
        searchPlaceholder: 'Search brands',
        selection: 'single',
        value: '',
      },
    ]);
    expect(screen.getByRole('button', { name: /^Filters/ })).toHaveTextContent(
      'Filters11 active',
    );
    await openFacet(user, /Brand/);
    await user.type(await screen.findByLabelText('Search brands'), 'Brand 4');
    expect(
      screen.getByRole('menuitemradio', { name: 'Unassigned' }),
    ).toBeVisible();
    expect(
      screen.queryByRole('menuitemradio', { name: 'Brand 5' }),
    ).not.toBeInTheDocument();
  });

  it('does not count an empty value when the facet has no empty option', () => {
    renderMenu([
      {
        defaultValue: 'all',
        key: 'status',
        label: 'Status',
        onChange: vi.fn(),
        options: [
          { label: 'All', value: 'all' },
          { label: 'Live', value: 'live' },
        ],
        selection: 'single',
        value: '',
      },
    ]);
    expect(screen.getByRole('button', { name: /^Filters/ })).toHaveTextContent(
      /^Filters$/,
    );
  });

  it('moves between the search box and the options with the arrow keys', async () => {
    const user = userEvent.setup();
    const options = Array.from({ length: 10 }, (_, index) => ({
      label: `Tag ${index}`,
      value: `tag-${index}`,
    }));
    renderMenu([
      {
        key: 'tags',
        label: 'Tags',
        onChange: vi.fn(),
        options,
        searchPlaceholder: 'Search tags',
        selection: 'multiple',
        values: [],
      },
    ]);
    await openFacet(user, /Tags/);
    const search = await screen.findByLabelText('Search tags');
    search.focus();
    await user.keyboard('{ArrowDown}');
    expect(
      screen.getByRole('menuitemcheckbox', { name: 'Tag 0' }),
    ).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(
      screen.getByRole('menuitemcheckbox', { name: 'Tag 1' }),
    ).toHaveFocus();
    await user.keyboard('{ArrowUp}{ArrowUp}');
    expect(search).toHaveFocus();
  });

  it('skips options the selection cap disabled when moving with the arrow keys', async () => {
    const user = userEvent.setup();
    const options = Array.from({ length: 10 }, (_, index) => ({
      label: `Tag ${index}`,
      value: `tag-${index}`,
    }));
    renderMenu([
      {
        key: 'tags',
        label: 'Tags',
        maxSelected: 1,
        onChange: vi.fn(),
        options,
        searchPlaceholder: 'Search tags',
        selection: 'multiple',
        values: ['tag-1'],
      },
    ]);
    await openFacet(user, /Tags/);
    const search = await screen.findByLabelText('Search tags');
    search.focus();
    await user.keyboard('{ArrowDown}');
    expect(
      screen.getByRole('menuitemcheckbox', { name: 'Tag 1' }),
    ).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(search).toHaveFocus();
  });
  it('fills the four texts from the app messages when none is passed', async () => {
    const user = userEvent.setup();
    useTranslationsMock.mockReturnValue(
      (key: string, values?: { count: number }) =>
        key === 'activeCount' ? `${values?.count} messages active` : key,
    );
    render(
      <FilterMenu
        facets={[
          {
            key: 'type',
            label: 'Type',
            onChange: vi.fn(),
            options: OPTIONS,
            selection: 'multiple',
            values: ['image'],
          },
        ]}
        onClear={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: /^menu/ }));

    expect(screen.getByText('1 messages active')).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'clear' })).toBeInTheDocument();
  });

  it('never reads the app messages when every text is passed', () => {
    useTranslationsMock.mockImplementation(() => {
      throw new Error('no intl provider');
    });

    expect(() =>
      renderMenu([
        {
          key: 'type',
          label: 'Type',
          onChange: vi.fn(),
          options: OPTIONS,
          selection: 'multiple',
          values: [],
        },
      ]),
    ).not.toThrow();
  });

  it('renders nothing when given no facets', () => {
    const { container } = render(
      <FilterMenu
        allLabel="All"
        clearLabel="Clear filters"
        facets={[]}
        getActiveCountLabel={(count) => `${count} active`}
        label="Filters"
        onClear={vi.fn()}
      />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it('shows empty feedback when search matches no options and clears stale search on Escape or close', async () => {
    const user = userEvent.setup();
    const options = Array.from({ length: 10 }, (_, index) => ({
      label: `Tag ${index}`,
      value: `tag-${index}`,
    }));
    renderMenu([
      {
        key: 'tags',
        label: 'Tags',
        onChange: vi.fn(),
        options,
        searchPlaceholder: 'Search tags',
        selection: 'multiple',
        values: [],
      },
    ]);

    await openFacet(user, /Tags/);
    const search = await screen.findByLabelText('Search tags');
    await user.type(search, 'does-not-exist');

    expect(
      screen.getByRole('menuitem', { name: 'No results found' }),
    ).toHaveAttribute('aria-disabled', 'true');

    // First Escape clears the query while keeping the menu open.
    await user.keyboard('{Escape}');
    expect(search).toHaveValue('');
    expect(
      screen.getByRole('menuitemcheckbox', { name: 'Tag 0' }),
    ).toBeVisible();

    // Second Escape on an empty input closes the menu instead of trapping focus.
    await user.keyboard('{Escape}');
    expect(screen.queryByLabelText('Search tags')).not.toBeInTheDocument();

    // Reopening after typing and closing with Escape resets the search query.
    await openFacet(user, /Tags/);
    const reopenedSearch = await screen.findByLabelText('Search tags');
    await user.type(reopenedSearch, 'Tag 4');
    await user.keyboard('{ArrowDown}{Escape}');
    await openFacet(user, /Tags/);
    expect(await screen.findByLabelText('Search tags')).toHaveValue('');
  });

  it('omits the limit footer when maxSelected is reached without a message', async () => {
    const user = userEvent.setup();
    renderMenu([
      {
        key: 'tags',
        label: 'Tags',
        maxSelected: 1,
        onChange: vi.fn(),
        options: OPTIONS,
        selection: 'multiple',
        values: ['image'],
      },
    ]);

    await openFacet(user, /Tags/);
    const disabled = await screen.findByRole('menuitemcheckbox', {
      name: 'Video',
    });
    expect(disabled).toHaveAttribute('aria-disabled', 'true');
    const subContent = disabled.closest('[data-dropdown-submenu]');
    expect(subContent?.querySelector('.border-t')).toBeNull();
  });

  it('emphasizes active facet summaries while keeping inactive summaries muted', async () => {
    const user = userEvent.setup();
    renderMenu([
      {
        key: 'category',
        label: 'Category',
        onChange: vi.fn(),
        options: OPTIONS,
        selection: 'multiple',
        values: ['image'],
      },
      {
        defaultValue: '',
        key: 'type',
        label: 'Type',
        onChange: vi.fn(),
        options: OPTIONS,
        selection: 'single',
        value: '',
      },
    ]);

    await user.click(screen.getByRole('button', { name: /^Filters/ }));
    expect(
      within(screen.getByRole('menuitem', { name: /Category/ })).getByText('1'),
    ).toHaveClass('font-medium', 'text-foreground');
    expect(
      within(screen.getByRole('menuitem', { name: /Type/ })).getByText('All'),
    ).toHaveClass('text-muted-foreground');
  });
});
