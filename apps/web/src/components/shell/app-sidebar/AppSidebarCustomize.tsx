'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Button } from '@ui/primitives/button';
import { Checkbox } from '@ui/primitives/checkbox';
import { GripVertical } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type PointerEvent, useRef, useState } from 'react';
import {
  moveRailAppBefore,
  moveRailAppBy,
} from '@/components/shell/app-rail/app-rail.order';
import type { AppSidebarCustomizeProps } from '@/props/ui/app-sidebar.props';

/**
 * Takes the place of the pages while the person chooses which ones the sidebar
 * shows, and in what order. The rest wait under More.
 */
export default function AppSidebarCustomize({
  onDone,
  onKeepChange,
  onOrderChange,
  pages,
}: AppSidebarCustomizeProps) {
  const translate = useTranslations('common.appSidebar');
  const translateRail = useTranslations('common.appRail');
  const listRef = useRef<HTMLUListElement>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const pageIds = pages.map((page) => page.id);

  const reorder = (pageId: string, next: readonly string[]) => {
    if (next === pageIds) return;
    onOrderChange(next);
    setAnnouncement(
      translateRail('reordered', {
        app: pages.find((page) => page.id === pageId)?.label ?? '',
        position: next.indexOf(pageId) + 1,
        total: next.length,
      }),
    );
  };

  // The list holds the pointer, not the handle: a row that changes place in
  // the page would lose it. Pointer events also cover touch, which has no
  // native drag.
  const startDrag = (event: PointerEvent, pageId: string) => {
    if (event.button !== 0) return;
    listRef.current?.setPointerCapture(event.pointerId);
    setDraggingId(pageId);
  };
  const drag = (event: PointerEvent<HTMLUListElement>) => {
    if (!draggingId) return;
    const { height, top } = event.currentTarget.getBoundingClientRect();
    const slot = Math.floor(((event.clientY - top) / height) * pageIds.length);
    const index = Math.min(Math.max(slot, 0), pageIds.length - 1);
    const target = pageIds[index] ?? draggingId;
    if (target === draggingId) return;
    // A short window scrolls the list along with the row.
    event.currentTarget.children[index]?.scrollIntoView({ block: 'nearest' });
    reorder(draggingId, moveRailAppBefore(pageIds, draggingId, target));
  };
  const endDrag = () => setDraggingId(null);

  return (
    <section
      aria-label={translate('customize')}
      className="rounded-lg bg-foreground/5 p-1"
      data-testid="app-sidebar-customize"
    >
      <div className="flex h-8 items-center justify-between pl-1.5">
        <h2 className="text-sm text-muted-foreground">
          {translate('customize')}
        </h2>
        <Button
          autoFocus
          onClick={onDone}
          size={ButtonSize.SM}
          textTransform="none"
          type="button"
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        >
          {translate('done')}
        </Button>
      </div>
      <ul
        className={cn(
          'flex flex-col',
          draggingId && 'cursor-grabbing select-none',
        )}
        onLostPointerCapture={endDrag}
        onPointerCancel={endDrag}
        onPointerMove={drag}
        onPointerUp={endDrag}
        ref={listRef}
      >
        {pages.map((page) => (
          <li
            className={cn(
              'flex h-8 items-center rounded pl-1.5 hover:bg-foreground/5',
              draggingId === page.id && 'bg-foreground/10',
            )}
            data-testid={`app-sidebar-customize-${page.id}`}
            key={page.id}
          >
            <div className="min-w-0 flex-1">
              <Checkbox
                className="rounded-full not-data-checked:border-muted-foreground"
                isChecked={page.isKept}
                label={
                  <span className="flex items-center gap-2 text-sm font-medium">
                    <page.icon
                      aria-hidden="true"
                      className="size-4 shrink-0 text-muted-foreground"
                    />
                    {page.label}
                  </span>
                }
                onCheckedChange={(isKept) =>
                  onKeepChange(page.id, isKept === true)
                }
              />
            </div>
            <Button
              ariaLabel={translate('reorderPage', { page: page.label })}
              className="shrink-0 cursor-grab touch-none"
              icon={<GripVertical aria-hidden="true" className="size-4" />}
              onKeyDown={(event) => {
                const delta =
                  event.key === 'ArrowUp'
                    ? -1
                    : event.key === 'ArrowDown'
                      ? 1
                      : 0;
                if (delta === 0) return;
                event.preventDefault();
                reorder(page.id, moveRailAppBy(pageIds, page.id, delta));
              }}
              onPointerDown={(event) => startDrag(event, page.id)}
              size={ButtonSize.ICON}
              type="button"
              variant={ButtonVariant.GHOST}
              withWrapper={false}
            />
          </li>
        ))}
      </ul>
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </section>
  );
}
