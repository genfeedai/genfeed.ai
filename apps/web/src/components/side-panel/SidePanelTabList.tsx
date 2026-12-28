'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Button } from '@ui/primitives/button';
import { Kbd } from '@ui/primitives/kbd';
import { useTranslations } from 'next-intl';
import { type KeyboardEvent, useEffect, useId, useRef } from 'react';
import { useSidePanel } from './side-panel.context';

const TYPING_SELECTOR =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

/**
 * What the panel shows while no tab is in front: everything it can open. Each
 * entry has a letter that works only while focus is in this list.
 */
export default function SidePanelTabList() {
  const translate = useTranslations('common.sidePanel');
  const titleId = useId();
  const panel = useSidePanel();
  const listRef = useRef<HTMLDivElement>(null);
  const shouldFocusList = panel?.shouldFocusList ?? false;

  // use-effect-audit: ignore moves keyboard focus into the list a person just asked for
  useEffect(() => {
    if (shouldFocusList) {
      listRef.current?.focus({ preventScroll: true });
    }
  }, [shouldFocusList]);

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
      ref={listRef}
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
                'flex min-h-10 w-full items-center gap-3 rounded-md px-3 py-1.5 text-left text-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
                blockedReason === null
                  ? 'text-foreground hover:bg-hover'
                  : 'cursor-not-allowed text-muted-foreground',
              )}
              onClick={() => {
                if (blockedReason === null) {
                  panel.openTab(id);
                }
              }}
              variant={ButtonVariant.UNSTYLED}
              withWrapper={false}
            >
              <Icon
                aria-hidden="true"
                className="size-4 shrink-0 text-muted-foreground"
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate">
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
