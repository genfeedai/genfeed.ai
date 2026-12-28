'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { EMPTY_STATES } from '@genfeedai/contracts/constants';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type {
  FilterMenuFacet,
  FilterMenuOption,
  FilterMenuProps,
} from '@genfeedai/props/ui/forms/filter-menu.props';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@ui/primitives/dropdown-menu';
import { Input } from '@ui/primitives/input';
import { SHELL_ICON_CLASS } from '@ui-constants/shell-chrome.constant';
import { ListFilter } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type KeyboardEvent, useRef, useState } from 'react';

/** A search box earns its place once a list is longer than a glance. */
const SEARCH_THRESHOLD = 8;

const MENU_ITEM_SELECTOR =
  '[role="menuitem"],[role="menuitemradio"],[role="menuitemcheckbox"]';

interface ResolvedFilterMenuProps
  extends Omit<
    FilterMenuProps,
    'allLabel' | 'clearLabel' | 'getActiveCountLabel' | 'label'
  > {
  allLabel: string;
  clearLabel: string;
  getActiveCountLabel: (count: number) => string;
  label: string;
}

function getActiveCount(facet: FilterMenuFacet): number {
  if (facet.selection === 'multiple') {
    return facet.values.length;
  }
  if (facet.isCounted === false) {
    return 0;
  }
  if (facet.value === '') {
    // An empty value is "no filter" unless the facet lists it as a real choice
    // next to a different default.
    const isChoice =
      facet.options.some((option) => option.value === '') &&
      facet.defaultValue !== undefined;
    return isChoice && facet.defaultValue !== '' ? 1 : 0;
  }
  return facet.value !== facet.defaultValue ? 1 : 0;
}

function getFacetSummary(facet: FilterMenuFacet, allLabel: string): string {
  if (facet.selection === 'single') {
    // The option the value points at names itself, so a default that is a real
    // choice ("Last 30 days") reads as that choice, not as "All".
    return (
      facet.options.find((option) => option.value === facet.value)?.label ??
      allLabel
    );
  }
  if (facet.values.length > 0) {
    return String(facet.values.length);
  }
  return allLabel;
}

function getMenuItems(root: HTMLElement | null): HTMLElement[] {
  return root
    ? Array.from(root.querySelectorAll<HTMLElement>(MENU_ITEM_SELECTOR)).filter(
        (item) => item.getAttribute('aria-disabled') !== 'true',
      )
    : [];
}

/** The label comes first, so typing its first letters still finds the option. */
function FilterMenuOptionLabel({ option }: { option: FilterMenuOption }) {
  return (
    <>
      {option.label}
      {option.iconLabel ? (
        <>
          {' '}
          <span className="sr-only">{option.iconLabel}</span>
        </>
      ) : null}
    </>
  );
}

function FilterMenuFacetItem({
  allLabel,
  facet,
  noResultsLabel,
}: {
  allLabel: string;
  facet: FilterMenuFacet;
  noResultsLabel?: string;
}) {
  const [searchTerm, setSearchTerm] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const term = searchTerm.trim().toLowerCase();
  const hasSearch =
    Boolean(facet.searchPlaceholder) && facet.options.length > SEARCH_THRESHOLD;
  const selectedValues =
    facet.selection === 'multiple' ? facet.values : [facet.value];
  // Selected options stay visible while searching so a filter never vanishes.
  const visibleOptions =
    hasSearch && term
      ? facet.options.filter(
          (option) =>
            selectedValues.includes(option.value) ||
            option.label.toLowerCase().includes(term),
        )
      : facet.options;

  const isFacetActive = getActiveCount(facet) > 0;
  const summary = getFacetSummary(facet, allLabel);

  // The search box is not a menu item, so the arrow keys never reach it. Down
  // leaves it for the first option; Up on the first option comes back to it.
  // Escape is handled on `DropdownMenuSubContent` (`onEscapeKeyDown`) so it
  // clears a non-empty query first and then lets Radix close the menu cleanly.
  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      return;
    }
    // Menu typeahead would otherwise swallow every keystroke.
    event.stopPropagation();
    if (event.key === 'Enter') {
      event.preventDefault();
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      getMenuItems(listRef.current)[0]?.focus();
    }
  };

  const handleListKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowUp' || !hasSearch) {
      return;
    }
    if (getMenuItems(listRef.current)[0] === event.target) {
      event.preventDefault();
      event.stopPropagation();
      searchRef.current?.focus();
    }
  };

  const isLimitReached =
    facet.selection === 'multiple' &&
    facet.maxSelected !== undefined &&
    facet.values.length >= facet.maxSelected;

  const emptyText =
    facet.emptyLabel ?? noResultsLabel ?? EMPTY_STATES.RESULTS_FOUND;

  return (
    <DropdownMenuSub
      onOpenChange={(open) => {
        if (!open) {
          setSearchTerm('');
        }
      }}
    >
      <DropdownMenuSubTrigger className="[&>svg]:ml-0">
        <span className="min-w-0 truncate">{facet.label}</span>
        <span
          className={cn(
            'ml-auto max-w-24 shrink-0 truncate text-xs tabular-nums',
            isFacetActive
              ? 'font-medium text-foreground'
              : 'text-muted-foreground',
          )}
        >
          {summary}
        </span>
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent
        className="min-w-52 max-w-[calc(100vw-2rem)] p-0"
        onEscapeKeyDown={(event) => {
          if (
            searchTerm.length > 0 &&
            document.activeElement === searchRef.current
          ) {
            event.preventDefault();
            setSearchTerm('');
          }
        }}
      >
        {hasSearch ? (
          <div className="p-1.5">
            <Input
              aria-label={facet.searchPlaceholder}
              className="h-control-sm text-xs"
              onChange={(event) => setSearchTerm(event.target.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder={facet.searchPlaceholder}
              ref={searchRef}
              value={searchTerm}
            />
          </div>
        ) : null}
        <div
          className="max-h-80 overflow-y-auto py-1"
          onKeyDown={handleListKeyDown}
          ref={listRef}
        >
          {visibleOptions.length === 0 ? (
            <DropdownMenuItem disabled>{emptyText}</DropdownMenuItem>
          ) : facet.selection === 'single' ? (
            <DropdownMenuRadioGroup
              onValueChange={facet.onChange}
              value={facet.value}
            >
              {visibleOptions.map((option) => (
                <DropdownMenuRadioItem
                  className={option.isLiteral ? 'normal-case' : undefined}
                  count={option.count}
                  key={option.value}
                  value={option.value}
                >
                  {option.icon}
                  <FilterMenuOptionLabel option={option} />
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          ) : (
            visibleOptions.map((option) => {
              const isChecked = facet.values.includes(option.value);
              return (
                <DropdownMenuCheckboxItem
                  checked={isChecked}
                  className={option.isLiteral ? 'normal-case' : undefined}
                  count={option.count}
                  disabled={isLimitReached && !isChecked}
                  key={option.value}
                  onCheckedChange={(checked) => {
                    if (checked) {
                      facet.onChange(
                        facet.values.includes(option.value)
                          ? [...facet.values]
                          : [...facet.values, option.value],
                      );
                    } else {
                      facet.onChange(
                        facet.values.filter((value) => value !== option.value),
                      );
                    }
                  }}
                  // Keep the menu open so several values can be picked in a row.
                  onSelect={(event) => event.preventDefault()}
                >
                  {option.icon}
                  <FilterMenuOptionLabel option={option} />
                </DropdownMenuCheckboxItem>
              );
            })
          )}
        </div>
        {isLimitReached &&
        facet.selection === 'multiple' &&
        facet.maxSelectedMessage ? (
          <DropdownMenuLabel className="border-t border-border normal-case tracking-normal">
            {facet.maxSelectedMessage}
          </DropdownMenuLabel>
        ) : null}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

/**
 * Every filter axis behind one ghost "Filters" trigger with an active-count
 * badge, so it weighs the same as refresh and the view menu in the subbar. Each
 * facet is a submenu with a checkable (multiple) or radio (single) list, so a
 * toolbar stays one line however many facets a page has. Owners keep the state
 * and the URL/query mapping; this component only renders and reports changes.
 *
 * The view takes every text as given; `FilterMenu` below fills the missing
 * ones from the app's messages.
 */
function FilterMenuView({
  align = 'end',
  allLabel,
  className,
  clearLabel,
  facets,
  getActiveCountLabel,
  isAttached = false,
  isIconOnly = false,
  label,
  noResultsLabel,
  onClear,
}: ResolvedFilterMenuProps) {
  if (facets.length === 0) {
    return null;
  }

  const activeCount = facets.reduce(
    (count, facet) => count + getActiveCount(facet),
    0,
  );

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          className={cn(
            'h-8 shrink-0 gap-1.5 px-2.5 text-xs',
            isAttached && 'h-auto px-2 py-1',
            isIconOnly && 'px-2 text-muted-foreground',
            activeCount > 0 && 'text-foreground',
            className,
          )}
          icon={<ListFilter aria-hidden="true" className={SHELL_ICON_CLASS} />}
          size={ButtonSize.SM}
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        >
          {isIconOnly ? <span className="sr-only">{label}</span> : label}
          {activeCount > 0 ? (
            <>
              <Badge
                aria-hidden="true"
                shape="pill"
                value={activeCount}
                variant="inverse"
              />
              <span className="sr-only">
                {getActiveCountLabel(activeCount)}
              </span>
            </>
          ) : null}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align={align}
        className="w-56 max-w-[calc(100vw-2rem)]"
      >
        {facets.map((facet) => (
          <FilterMenuFacetItem
            allLabel={allLabel}
            facet={facet}
            key={facet.key}
            noResultsLabel={noResultsLabel}
          />
        ))}
        {activeCount > 0 ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onClear}>{clearLabel}</DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The menu with the product app's messages filled in where a text is not given. */
function TranslatedFilterMenu({
  allLabel,
  clearLabel,
  getActiveCountLabel,
  label,
  ...props
}: FilterMenuProps) {
  const translate = useTranslations('ui.filtersButton');

  return (
    <FilterMenuView
      {...props}
      allLabel={allLabel ?? translate('all')}
      clearLabel={clearLabel ?? translate('clear')}
      getActiveCountLabel={
        getActiveCountLabel ??
        ((count: number) => translate('activeCount', { count }))
      }
      label={label ?? translate('menu')}
    />
  );
}

/**
 * The Filters menu of a page. Every filter axis of the page is a facet of this
 * one menu. The four texts default to the app's `ui.filtersButton` messages; a
 * caller without an intl provider (the marketing site) passes all four, and the
 * messages are never read.
 */
export default function FilterMenu(props: FilterMenuProps) {
  const { allLabel, clearLabel, getActiveCountLabel, label } = props;

  if (
    allLabel !== undefined &&
    clearLabel !== undefined &&
    getActiveCountLabel !== undefined &&
    label !== undefined
  ) {
    return (
      <FilterMenuView
        {...props}
        allLabel={allLabel}
        clearLabel={clearLabel}
        getActiveCountLabel={getActiveCountLabel}
        label={label}
      />
    );
  }

  return <TranslatedFilterMenu {...props} />;
}
