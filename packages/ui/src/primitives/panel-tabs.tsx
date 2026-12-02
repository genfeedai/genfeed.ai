'use client';

import type { PanelTabsProps } from '@genfeedai/contracts/interfaces';
import { cn } from '@genfeedai/helpers';
import { SegmentedControl } from './segmented-control';

/**
 * Panels that share one switcher: the open ones, the shared segmented bar on
 * top and the active panel under it. A panel marked `keepMounted` stays in the
 * page, hidden, while another one is active.
 */
function PanelTabs({
  activeTab,
  ariaLabel,
  className,
  emptyState,
  footer,
  items,
  onTabChange,
  testId,
}: PanelTabsProps) {
  const openItems = items.filter((item) => item.isOpen);
  return (
    <div
      className={cn(
        '@container/panel-tabs flex h-full min-h-0 min-w-0 flex-col',
        className,
      )}
      data-testid={testId}
    >
      {openItems.length > 0 ? (
        <div className="flex h-12 shrink-0 items-center border-b border-border px-2">
          <SegmentedControl
            ariaLabel={ariaLabel}
            className="min-w-0 flex-1"
            isFullWidth
            onValueChange={onTabChange}
            options={openItems.map((item) => {
              const Icon = item.icon;
              return {
                ariaLabel: item.label,
                icon: Icon ? <Icon className="size-3.5 shrink-0" /> : undefined,
                label: (
                  <span
                    className={cn(
                      'truncate',
                      Icon && 'hidden @[360px]/panel-tabs:inline',
                    )}
                  >
                    {item.label}
                  </span>
                ),
                tooltip: item.label,
                value: item.id,
              };
            })}
            size="sm"
            value={activeTab ?? undefined}
          />
        </div>
      ) : null}
      {activeTab === null ? (
        <div className="flex min-h-0 flex-1 items-center justify-center p-6">
          {emptyState}
        </div>
      ) : null}
      {items
        .filter((item) => activeTab === item.id || item.keepMounted)
        .map((item) => (
          <div
            className={cn(
              'min-h-0 flex-1 flex-col overflow-y-auto',
              activeTab === item.id ? 'flex' : 'hidden',
            )}
            data-testid={item.testId}
            hidden={activeTab !== item.id}
            key={item.id}
          >
            {item.content}
          </div>
        ))}
      {footer}
    </div>
  );
}

export { PanelTabs };
