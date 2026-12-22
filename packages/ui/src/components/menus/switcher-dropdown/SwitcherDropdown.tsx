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
import { Check } from 'lucide-react';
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

  const commandRef = useRef<HTMLDivElement>(null);
  const allItems = sections
    ? sections.flatMap((section) => section.items)
    : items;

  // cmdk owns keyboard nav, type-ahead highlight, and listbox ARIA, but we
  // keep filtering/ordering explicit (shouldFilter={false}) to preserve the
  // existing substring match + alphabetical label sort rather than cmdk's
  // fuzzy command-score ranking.
  const filterItems = (candidates: SwitcherDropdownItem[]) =>
    candidates
      .filter((item) =>
        item.label.toLowerCase().includes(searchTerm.toLowerCase()),
      )
      .sort((a, b) => {
        if (Boolean(a.isPinned) !== Boolean(b.isPinned)) {
          return a.isPinned ? -1 : 1;
        }
        return a.label.localeCompare(b.label);
      });
  const filteredItems = filterItems(allItems);

  const activeItemId =
    filteredItems.find((item) => item.isActive)?.id ??
    filteredItems[0]?.id ??
    '';

  const close = useCallback(() => {
    setIsOpen(false);
    setSearchTerm('');
    setHighlightedValue('');
    onOpenChange?.(false);
  }, [onOpenChange]);

  const handleSelect = useCallback(
    (item: SwitcherDropdownItem, sectionId?: string) => {
      close();
      // Selecting the already-active item just closes — don't re-fire switch.
      if (!item.isActive) {
        onSelect(item.id, sectionId);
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
  const renderItem = (item: SwitcherDropdownItem, sectionId?: string) => (
    <SwitcherItem
      key={item.id}
      item={item}
      onSelect={() => handleSelect(item, sectionId)}
      onImageError={onImageError}
      onAction={handleAction}
    />
  );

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
          setHighlightedValue(
            allItems.find((item) => item.isActive)?.id ?? allItems[0]?.id ?? '',
          );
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
            className={cn('p-0', sections ? 'max-h-96 pb-1.5' : 'max-h-64')}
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
  item,
  onAction,
  onImageError,
  onSelect,
}: {
  item: SwitcherDropdownItem;
  onAction: (action: SwitcherDropdownTrailingAction) => void;
  onImageError?: () => void;
  onSelect: () => void;
}) {
  const trailingActions = item.trailingActions ?? [];

  return (
    <div
      className={cn(
        'group flex min-h-9 w-full items-center transition-colors duration-150',
        // Active = wash + check only. No ring/border. Keyboard cursor on an
        // inactive row is a quieter wash, never a second selected treatment.
        item.isActive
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
        aria-current={item.isActive ? 'true' : undefined}
        className={cn(
          'flex min-w-0 flex-1 items-center gap-2.5 rounded-none bg-transparent px-3 py-2 text-sm transition-colors duration-150 data-[selected=true]:bg-transparent data-[disabled=true]:opacity-100',
          item.isActive
            ? 'cursor-default font-medium text-foreground'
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
          {item.isActive ? (
            <Check
              className="size-3.5 text-primary"
              aria-hidden
              data-testid="switcher-item-active-check"
            />
          ) : null}
        </span>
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
