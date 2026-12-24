'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type {
  SwitcherDropdownItem,
  SwitcherDropdownProps,
  SwitcherDropdownTrailingAction,
} from '@genfeedai/props/ui/menus/switcher-dropdown.props';
import { BrandAvatar } from '@ui/primitives/brand-avatar';
import { Button } from '@ui/primitives/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@ui/primitives/command';
import {
  Popover,
  PopoverPanelContent,
  PopoverTrigger,
} from '@ui/primitives/popover';
import { hoverRevealClassName } from '@ui/styles/hover-reveal';
import { SHELL_CHROME_FOCUS_CLASS } from '@ui-constants/shell-chrome.constant';
import { Check, ChevronDown, ChevronRight } from 'lucide-react';
import Link from 'next/link';
import type React from 'react';
import {
  cloneElement,
  isValidElement,
  type KeyboardEvent,
  useCallback,
  useRef,
  useState,
} from 'react';

// Relative import: @ui/lib/* isn't aliased (the @ui test alias maps to
// src/components), and accordion.tsx sources this same hook the same way.
// biome-ignore lint/style/noRestrictedImports: no alias reaches src/lib in tests
import { useMounted } from '../../../lib/hooks';

const NO_ITEMS: SwitcherDropdownItem[] = [];

function matchesSearch(item: SwitcherDropdownItem, searchTerm: string) {
  return item.label.toLowerCase().includes(searchTerm.toLowerCase());
}

/** The nested rows a search reaches: all of them when it names their parent. */
function searchChildren(item: SwitcherDropdownItem, searchTerm: string) {
  const children = item.children ?? NO_ITEMS;
  return matchesSearch(item, searchTerm)
    ? children
    : // A pinned row such as "All brands" stands for its parent, not for itself.
      children.filter(
        (child) => !child.isPinned && matchesSearch(child, searchTerm),
      );
}

function sortItems(items: SwitcherDropdownItem[]) {
  return [...items].sort((a, b) => {
    if (Boolean(a.isPinned) !== Boolean(b.isPinned)) {
      return a.isPinned ? -1 : 1;
    }
    return a.label.localeCompare(b.label);
  });
}

export default function SwitcherDropdown({
  items = NO_ITEMS,
  sections,
  renderTrigger,
  onSelect,
  onOpenChange,
  onImageError,
  isDisabled = false,
  isLoading = items.length === 0,
  emptyMessage = 'No results',
  minWidth = 220,
  className,
  hasSearch = false,
  searchPlaceholder = 'Search…',
}: SwitcherDropdownProps) {
  // Client-only mount guard: the Popover renders after hydration so the
  // trigger's SSR markup matches. Sourced from the shared hook so the
  // mount-effect state lives in one place instead of flashing inline here.
  const isMounted = useMounted();
  const [isOpen, setIsOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  // cmdk's keyboard cursor. Pin to the active item on open so we never light
  // up a non-selected row just because the active one was previously disabled
  // and cmdk auto-jumped to the next option.
  const [highlightedValue, setHighlightedValue] = useState('');

  // The one row whose nested rows show.
  const [openItemId, setOpenItemId] = useState<string | null>(null);

  const commandRef = useRef<HTMLDivElement>(null);
  const allItems = sections
    ? sections.flatMap((section) => section.items)
    : items;

  // cmdk owns keyboard nav, type-ahead highlight, and listbox ARIA, but we
  // keep filtering/ordering explicit (shouldFilter={false}) to preserve the
  // existing substring match + alphabetical label sort rather than cmdk's
  // fuzzy command-score ranking.
  const filterItems = (candidates: SwitcherDropdownItem[]) =>
    sortItems(
      candidates.filter(
        (item) =>
          matchesSearch(item, searchTerm) ||
          searchChildren(item, searchTerm).length > 0,
      ),
    );
  const filteredItems = filterItems(allItems);

  const activeItem = filteredItems.find((item) => item.isActive);
  const activeItemId =
    activeItem?.children?.find((child) => child.isActive)?.id ??
    activeItem?.id ??
    filteredItems[0]?.id ??
    '';

  const close = useCallback(() => {
    setIsOpen(false);
    setSearchTerm('');
    setHighlightedValue('');
    onOpenChange?.(false);
  }, [onOpenChange]);

  const handleSelect = useCallback(
    (item: SwitcherDropdownItem, sectionId?: string, parentId?: string) => {
      close();
      // Selecting the already-active item just closes — don't re-fire switch.
      if (!item.isActive) {
        onSelect(item.id, sectionId, parentId);
      }
    },
    [close, onSelect],
  );

  const renderedTrigger = renderTrigger({ isDisabled, isOpen });
  const trigger = isValidElement(renderedTrigger) ? (
    cloneElement(
      renderedTrigger as React.ReactElement<Record<string, unknown>>,
      {
        ...((renderedTrigger.props as Record<string, unknown>) ?? {}),
        'aria-disabled': isDisabled,
        className: cn(
          className,
          (renderedTrigger.props as { className?: string }).className,
        ),
        disabled:
          typeof (renderedTrigger.props as { disabled?: boolean }).disabled ===
          'boolean'
            ? (renderedTrigger.props as { disabled?: boolean }).disabled ||
              isDisabled
            : isDisabled,
      },
    )
  ) : (
    <Button
      variant={ButtonVariant.UNSTYLED}
      withWrapper={false}
      className={className}
      isDisabled={isDisabled}
    >
      {renderedTrigger}
    </Button>
  );

  if (!isMounted) {
    return trigger;
  }

  const handleAction = (action: SwitcherDropdownTrailingAction) => {
    close();
    action.onAction();
  };
  const toggleItem = (item: SwitcherDropdownItem) => {
    // From a search result, the row opens in the full list.
    setOpenItemId(searchTerm || openItemId !== item.id ? item.id : null);
    setSearchTerm('');
    setHighlightedValue(item.id);
  };
  const renderItem = (item: SwitcherDropdownItem, sectionId?: string) => {
    if (!item.children) {
      return (
        <SwitcherItem
          key={item.id}
          item={item}
          onSelect={() => handleSelect(item, sectionId)}
          onImageError={onImageError}
          onAction={handleAction}
        />
      );
    }

    const isExpanded = searchTerm !== '' || openItemId === item.id;
    const nestedItems = isExpanded
      ? sortItems(searchChildren(item, searchTerm))
      : NO_ITEMS;
    return (
      <div key={item.id}>
        <SwitcherItem
          item={item}
          isExpanded={isExpanded}
          // Found only through its nested rows: it says where they belong, and
          // Enter goes to the row that was searched for.
          isDisabled={!matchesSearch(item, searchTerm)}
          onSelect={() => toggleItem(item)}
          onImageError={onImageError}
          onAction={handleAction}
        />
        {isExpanded ? (
          <div
            aria-label={item.label}
            className="ml-5.5 border-l border-border"
            role="group"
          >
            {nestedItems.map((child) => (
              <SwitcherItem
                key={child.id}
                item={child}
                onSelect={() => handleSelect(child, sectionId, item.id)}
                onImageError={onImageError}
                onAction={handleAction}
              />
            ))}
            {searchTerm
              ? null
              : item.childActions?.map((action) => (
                  <CommandItem
                    key={action.ariaLabel}
                    className="min-h-9 gap-2.5 rounded-none px-3 text-muted-foreground data-[selected=true]:bg-foreground/5"
                    onSelect={() => handleAction(action)}
                    value={`${item.id}:${action.ariaLabel}`}
                  >
                    <span
                      aria-hidden
                      className="flex size-5 shrink-0 items-center justify-center"
                    >
                      <action.icon className="size-3.5" />
                    </span>
                    {action.ariaLabel}
                  </CommandItem>
                ))}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <Popover
      open={isOpen}
      onOpenChange={(nextOpen) => {
        if (isDisabled) {
          return;
        }
        setIsOpen(nextOpen);
        if (nextOpen) {
          // Pin keyboard cursor on the active brand/org so a non-selected row
          // is never auto-highlighted just because it is first in the list.
          setHighlightedValue(activeItemId);
          setOpenItemId(activeItem?.children ? activeItem.id : null);
        } else {
          setSearchTerm('');
          setHighlightedValue('');
        }
        onOpenChange?.(nextOpen);
      }}
    >
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>

      <PopoverPanelContent
        align="start"
        className="p-0"
        onOpenAutoFocus={(event) => {
          // Without a search field the first control would be an action icon,
          // and Enter would press it. The list takes the keyboard instead.
          if (hasSearch) return;
          event.preventDefault();
          commandRef.current?.focus();
        }}
        style={{
          width: `max(var(--radix-popover-trigger-width), ${minWidth}px)`,
        }}
      >
        <Command
          ref={commandRef}
          shouldFilter={false}
          className="bg-transparent outline-none"
          value={highlightedValue || activeItemId}
          onValueChange={setHighlightedValue}
        >
          {hasSearch && (
            <CommandInput
              value={searchTerm}
              onValueChange={setSearchTerm}
              placeholder={searchPlaceholder}
            />
          )}

          <CommandList
            className={cn('p-0', sections ? 'max-h-120 pb-1.5' : 'max-h-64')}
          >
            <CommandEmpty>{isLoading ? 'Loading…' : emptyMessage}</CommandEmpty>

            {sections
              ? sections.map((section) => {
                  const sectionItems = filterItems(section.items);
                  // A search shows only the lists it reaches.
                  if (searchTerm && sectionItems.length === 0) {
                    return null;
                  }
                  return (
                    <div className="relative" key={section.id}>
                      <CommandGroup
                        className="p-0 [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pb-1.5 [&_[cmdk-group-heading]]:pt-3"
                        heading={section.label}
                      >
                        {sectionItems.map((item) =>
                          renderItem(item, section.id),
                        )}
                      </CommandGroup>
                      {/* A sibling of the group, whose title is hidden from
                          assistive technology along with all it contains. */}
                      {section.actions && section.actions.length > 0 ? (
                        <div className="absolute right-1.5 top-1.5 flex items-center gap-0.5">
                          {section.actions.map((action) => (
                            <TrailingActionControl
                              key={action.ariaLabel}
                              action={action}
                              onAction={handleAction}
                            />
                          ))}
                        </div>
                      ) : null}
                      {allItems.length > 0 && section.items.length === 0 ? (
                        <p className="px-3 py-2 text-sm text-muted-foreground">
                          {section.isLoading
                            ? 'Loading…'
                            : (section.emptyMessage ?? emptyMessage)}
                        </p>
                      ) : null}
                    </div>
                  );
                })
              : filteredItems.map((item) => renderItem(item))}
          </CommandList>
        </Command>
      </PopoverPanelContent>
    </Popover>
  );
}

function SwitcherItem({
  isDisabled = false,
  isExpanded,
  item,
  onAction,
  onImageError,
  onSelect,
}: {
  isDisabled?: boolean;
  /** Set on a row with nested rows: whether they show. */
  isExpanded?: boolean;
  item: SwitcherDropdownItem;
  onAction: (action: SwitcherDropdownTrailingAction) => void;
  onImageError?: () => void;
  onSelect: () => void;
}) {
  const trailingActions = item.trailingActions ?? [];
  const isParent = isExpanded !== undefined;
  // An open row leaves the selected look to the nested row in use.
  const isSelected = item.isActive && !isExpanded;
  const Chevron = isExpanded ? ChevronDown : ChevronRight;

  return (
    <div
      className={cn(
        'group flex min-h-9 w-full items-center transition-colors duration-150',
        // Active = wash + check only. No ring/border. Keyboard cursor on an
        // inactive row is a quieter wash, never a second selected treatment.
        isSelected
          ? 'bg-foreground/10'
          : 'hover:bg-foreground/5 has-[[data-selected=true]]:bg-foreground/5',
      )}
    >
      {/* Active stays selectable so cmdk can keep the keyboard cursor on it
          (disabled items are skipped → previous bug lit the next brand).
          Gear is a sibling, not nested, to avoid interactive-in-interactive. */}
      <CommandItem
        value={item.id}
        onSelect={onSelect}
        disabled={isDisabled}
        aria-current={item.isActive ? 'true' : undefined}
        aria-expanded={isExpanded}
        className={cn(
          'flex min-w-0 flex-1 items-center gap-2.5 rounded-none bg-transparent px-3 py-2 text-sm transition-colors duration-150 data-[selected=true]:bg-transparent data-[disabled=true]:opacity-100',
          item.isActive
            ? cn(
                'font-medium text-foreground',
                isParent ? 'cursor-pointer' : 'cursor-default',
              )
            : 'cursor-pointer font-normal text-foreground/60 data-[selected=true]:text-foreground/80 group-hover:text-foreground',
        )}
      >
        {/* Avatar or icon */}
        {item.icon ? (
          <span
            aria-hidden
            className="flex size-5 shrink-0 items-center justify-center rounded bg-muted text-muted-foreground"
          >
            <item.icon className="size-3.5" />
          </span>
        ) : (
          <BrandAvatar
            alt={item.label}
            name={item.label}
            onLoadingStatusChange={(status) => {
              if (status === 'error') {
                onImageError?.();
              }
            }}
            size="xs"
            src={item.imageUrl}
          />
        )}

        <span className="flex-1 truncate text-left">{item.label}</span>

        {/* Reserve check width so inactive rows don't jump when active has ✓ */}
        <span className="flex size-3.5 flex-shrink-0 items-center justify-center">
          {isSelected ? (
            <Check
              className="size-3.5 text-primary"
              aria-hidden
              data-testid="switcher-item-active-check"
            />
          ) : null}
        </span>
        {isParent ? (
          <Chevron
            aria-hidden
            className="size-3.5 shrink-0 text-muted-foreground"
          />
        ) : null}
      </CommandItem>

      {trailingActions.length > 0 ? (
        <div
          className={cn(
            'flex shrink-0 items-center gap-0.5 [&>:last-child]:mr-1.5',
            hoverRevealClassName(),
            // Hidden actions take no room, so the checks of every list line up.
            '[@media(hover:hover)]:w-0 [@media(hover:hover)]:overflow-hidden',
            '[@media(hover:hover)]:group-hover:w-auto [@media(hover:hover)]:group-focus-within:w-auto',
          )}
        >
          {trailingActions.map((action) => (
            <TrailingActionControl
              key={action.ariaLabel}
              action={action}
              onAction={onAction}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

const TRAILING_ACTION_CLASSNAME = cn(
  'flex size-7 flex-shrink-0 items-center justify-center rounded text-muted-foreground transition-colors duration-150',
  'group-hover:text-foreground hover:text-foreground',
  SHELL_CHROME_FOCUS_CLASS,
);

/** The list answers Enter by choosing its highlighted row, also from here. */
function keepKeyFromList(event: KeyboardEvent<HTMLElement>) {
  if (event.key === 'Enter') event.stopPropagation();
}

function TrailingActionControl({
  action,
  onAction,
}: {
  action: SwitcherDropdownTrailingAction;
  onAction: (action: SwitcherDropdownTrailingAction) => void;
}) {
  const Icon = action.icon;

  if (action.href) {
    const isNewTab = action.target === '_blank';

    // Real anchor: middle/cmd/ctrl-click and "open in new tab" work natively.
    // Modified clicks keep the menu open and are never preventDefault-ed.
    return (
      <Link
        href={action.href}
        target={action.target}
        rel={isNewTab ? 'noopener noreferrer' : undefined}
        aria-label={action.ariaLabel}
        title={action.ariaLabel}
        onClick={(event) => {
          event.stopPropagation();
          if (
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey ||
            event.button !== 0
          ) {
            return;
          }
          onAction(action);
        }}
        onAuxClick={(event) => event.stopPropagation()}
        onKeyDown={keepKeyFromList}
        className={TRAILING_ACTION_CLASSNAME}
      >
        <Icon className="size-3.5" />
      </Link>
    );
  }

  return (
    <Button
      variant={ButtonVariant.UNSTYLED}
      withWrapper={false}
      ariaLabel={action.ariaLabel}
      title={action.ariaLabel}
      onClick={() => onAction(action)}
      onKeyDown={keepKeyFromList}
      className={TRAILING_ACTION_CLASSNAME}
    >
      <Icon className="size-3.5" />
    </Button>
  );
}
