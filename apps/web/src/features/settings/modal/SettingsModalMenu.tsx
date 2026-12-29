'use client';

import { CardEmptySize } from '@genfeedai/contracts';
import { EmptyState } from '@ui/primitives/empty-state';
import type { LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Fragment, type ReactElement } from 'react';
import MenuItem from '@/components/menus/item/MenuItem';

interface SettingsModalMenuItem {
  /** The heading the entry sits under, in the reader's language. */
  group: string;
  icon: LucideIcon;
  id: string;
  label: string;
}

interface SettingsModalMenuProps {
  activeId: string;
  items: readonly SettingsModalMenuItem[];
  onSelect: (id: string) => void;
  /** What the menu's search field holds; it filters the entries by name. */
  query: string;
}

/** The menu of a settings window: its pages under their group headings. */
export default function SettingsModalMenu({
  activeId,
  items,
  onSelect,
  query,
}: SettingsModalMenuProps): ReactElement {
  const translate = useTranslations('common.appRail');
  const needle = query.trim().toLowerCase();
  const visibleItems = needle
    ? items.filter((item) => item.label.toLowerCase().includes(needle))
    : items;
  const hasSeveralGroups = new Set(items.map((item) => item.group)).size > 1;

  if (visibleItems.length === 0) {
    return (
      <EmptyState
        size={CardEmptySize.SM}
        title={translate('noSettingsMatch', { query })}
      />
    );
  }

  return (
    <ul className="flex flex-col gap-px">
      {visibleItems.map((item, index) => {
        const startsGroup =
          hasSeveralGroups &&
          !needle &&
          (index === 0 || visibleItems[index - 1]?.group !== item.group);

        return (
          <Fragment key={item.id}>
            {startsGroup ? (
              <li
                aria-hidden="true"
                className="px-2 pb-1 pt-3 text-xs font-medium text-muted-foreground first:pt-1"
              >
                {item.group}
              </li>
            ) : null}
            <MenuItem
              isActive={item.id === activeId}
              label={item.label}
              onClick={() => onSelect(item.id)}
              outline={item.icon}
              solid={item.icon}
              variant="icon"
            />
          </Fragment>
        );
      })}
    </ul>
  );
}
