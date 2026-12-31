'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Plus, X } from 'lucide-react';
import { Fragment, type KeyboardEvent, useLayoutEffect, useRef } from 'react';
import { Button } from './button';
import type { ClosableTabsProps } from './closable-tabs.types';

const FOCUS_CLASS =
  'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:ring-offset-0';

export function getClosableTabId(idPrefix: string, id: string): string {
  return `${idPrefix}-tab-${id}`;
}

/**
 * A row of tabs people open and close. Only the tab in front shows its label
 * and a close button; every other tab is its icon, named by a tooltip. The
 * left and right arrows, Home and End move between tabs, Enter or Space brings
 * one forward and Delete closes it.
 *
 * This is the one place that builds tabs by hand (`tabRowFiles` in
 * `scripts/ui/control-guard.ts`). A choice between fixed views of the same
 * thing stays a `SegmentedControl`.
 */
export function ClosableTabs({
  activeId,
  addLabel,
  ariaLabel,
  className,
  closeLabel,
  idPrefix,
  items,
  onAdd,
  onClose,
  onSelect,
  ref,
}: ClosableTabsProps) {
  const rowRef = useRef<HTMLDivElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const hasClosedRef = useRef(false);
  const tabStopId = items.some((item) => item.id === activeId)
    ? activeId
    : items[0]?.id;

  const getTab = (id: string | null | undefined) =>
    items.some((item) => item.id === id)
      ? document.getElementById(getClosableTabId(idPrefix, id ?? ''))
      : null;

  // Closing removes the control that had focus: hand it to the tab that came
  // forward, or to the add button when none did.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the tabs change, which is when a close lands
  useLayoutEffect(() => {
    if (hasClosedRef.current) {
      hasClosedRef.current = false;
      (getTab(activeId) ?? addRef.current)?.focus({ preventScroll: true });
    }
    getTab(activeId)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [activeId, items]);

  const closeTab = (id: string) => {
    hasClosedRef.current = Boolean(
      rowRef.current?.contains(document.activeElement),
    );
    onClose(id);
  };

  const handleKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    const targets: Record<string, number> = {
      ArrowLeft: (index - 1 + items.length) % items.length,
      ArrowRight: (index + 1) % items.length,
      End: items.length - 1,
      Home: 0,
    };
    const target = targets[event.key];
    if (target !== undefined) {
      event.preventDefault();
      getTab(items[target]?.id)?.focus();
      return;
    }
    const item = items[index];
    if (event.key === 'Delete' && item && item.isClosable !== false) {
      event.preventDefault();
      closeTab(item.id);
    }
  };

  return (
    <div
      className={cn('flex min-w-0 items-center gap-1', className)}
      ref={(node) => {
        rowRef.current = node;
        if (typeof ref === 'function') {
          ref(node);
        } else if (ref) {
          ref.current = node;
        }
      }}
    >
      {/* A tab list may only hold tabs. The close button sits beside its tab,
          so the list names its tabs instead of wrapping them. */}
      <div
        aria-label={ariaLabel}
        aria-owns={items
          .map((item) => getClosableTabId(idPrefix, item.id))
          .join(' ')}
        className="sr-only"
        role="tablist"
      />
      <div className="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none]">
        {items.map((item, index) => {
          const isActive = item.id === activeId;

          return (
            <Fragment key={item.id}>
              <div
                className={cn(
                  'flex h-8 items-center rounded-md',
                  isActive ? 'min-w-20 max-w-52 bg-accent' : 'shrink-0',
                )}
                data-active={isActive}
              >
                <Button
                  aria-keyshortcuts={
                    item.isClosable === false ? undefined : 'Delete'
                  }
                  aria-selected={isActive}
                  ariaLabel={item.label}
                  className={cn(
                    'flex h-8 min-w-0 items-center gap-1 rounded-md text-xs font-medium [&_svg]:size-4 [&_svg]:shrink-0',
                    FOCUS_CLASS,
                    isActive
                      ? cn(
                          'flex-1 pl-2 text-foreground',
                          item.isClosable === false && 'pr-2',
                        )
                      : 'w-8 justify-center text-muted-foreground hover:bg-hover hover:text-foreground',
                  )}
                  id={getClosableTabId(idPrefix, item.id)}
                  onClick={() => onSelect(item.id)}
                  onKeyDown={(event) => handleKeyDown(event, index)}
                  role="tab"
                  tabIndex={item.id === tabStopId ? 0 : -1}
                  tooltip={item.label}
                  variant={ButtonVariant.UNSTYLED}
                  withWrapper={false}
                >
                  {item.icon}
                  {isActive ? (
                    <span className="min-w-0 truncate">{item.label}</span>
                  ) : null}
                </Button>
                {isActive && item.isClosable !== false ? (
                  <Button
                    ariaLabel={closeLabel(item.closeName ?? item.label)}
                    className={cn(
                      'mr-0.5 flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-hover hover:text-foreground',
                      FOCUS_CLASS,
                    )}
                    onClick={() => closeTab(item.id)}
                    variant={ButtonVariant.UNSTYLED}
                    withWrapper={false}
                  >
                    <X aria-hidden="true" className="size-3.5" />
                  </Button>
                ) : null}
              </div>
              {item.hasDividerAfter ? (
                <span
                  aria-hidden="true"
                  data-testid="closable-tabs-divider"
                  className="mx-1 h-4 w-px shrink-0 bg-border-strong"
                />
              ) : null}
            </Fragment>
          );
        })}
      </div>
      {onAdd ? (
        <Button
          ariaLabel={addLabel}
          className={cn('size-8 shrink-0 text-muted-foreground', FOCUS_CLASS)}
          onClick={onAdd}
          ref={addRef}
          size={ButtonSize.ICON}
          tooltip={addLabel}
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        >
          <Plus aria-hidden="true" className="size-4" />
        </Button>
      ) : null}
    </div>
  );
}
