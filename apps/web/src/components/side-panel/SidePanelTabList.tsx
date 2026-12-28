'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Button } from '@ui/primitives/button';
import { Kbd } from '@ui/primitives/kbd';
import { useTranslations } from 'next-intl';
import { type KeyboardEvent, useId } from 'react';
import { useSidePanel } from './side-panel.context';

const TYPING_SELECTOR =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

/** Moves focus into the list as soon as it is on screen. */
function focusList(list: HTMLDivElement | null): void {
  list?.focus({ preventScroll: true });
}

/**
 * What the panel shows while no tab is in front: everything it can open. Each
 * entry has a letter that works only while focus is in this list.
 */
export default function SidePanelTabList() {
  const translate = useTranslations('common.sidePanel');
  const titleId = useId();
  const panel = useSidePanel();

  if (!panel) {
    return null;
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      (event.target instanceof Element && event.target.closest(TYPING_SELECTOR))
    ) {
      return;
    }
    const entry = panel.entries.find(
      (item) => item.letter === event.key.toUpperCase(),
    );
    if (entry && entry.blockedReason === null) {
      event.preventDefault();
      panel.openTab(entry.id);
    }
  };

  return (
    <div
      aria-labelledby={titleId}
      className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-6 pb-8 pt-[12vh] outline-hidden"
      data-testid="side-panel-list"
      onKeyDown={handleKeyDown}
      // Only a list the person asked for takes focus.
      ref={panel.shouldFocusList ? focusList : undefined}
      role="group"
      tabIndex={-1}
    >
      <h2 className="mb-4 text-sm font-medium text-foreground" id={titleId}>
        {translate('openTab')}
      </h2>
      <ul className="flex w-full max-w-72 flex-col gap-0.5">
        {panel.entries.map(({ blockedReason, icon: Icon, id, letter }) => (
          <li key={id}>
            <Button
              aria-disabled={blockedReason !== null}
              aria-keyshortcuts={letter}
              className={cn(
                'h-auto min-h-10 w-full',
                blockedReason !== null && 'cursor-not-allowed',
              )}
              onClick={() => {
                if (blockedReason === null) {
                  panel.openTab(id);
                }
              }}
              size={ButtonSize.LG}
              variant={ButtonVariant.GHOST}
              withWrapper={false}
            >
              <Icon
                aria-hidden="true"
                className="size-4 shrink-0 text-muted-foreground"
              />
              <span className="min-w-0 flex-1">
                <span
                  className={cn(
                    'block truncate',
                    blockedReason === null && 'text-foreground',
                  )}
                >
                  {translate(`tabs.${id}`)}
                </span>
                {blockedReason === null ? null : (
                  <span className="block text-xs">
                    {translate(`blocked.${blockedReason}`)}
                  </span>
                )}
              </span>
              <Kbd aria-hidden="true">{letter}</Kbd>
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
