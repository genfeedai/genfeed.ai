import type { ReactNode, Ref } from 'react';

export interface ClosableTabItem {
  /** What closing it closes, when that is more than this one tab. */
  readonly closeName?: string;
  /** Draws a divider after the last tab of a group. */
  readonly hasDividerAfter?: boolean;
  readonly icon: ReactNode;
  readonly id: string;
  /** `false` for a tab that belongs to the page and cannot be closed. */
  readonly isClosable?: boolean;
  /** Shown on the active tab; the tooltip and accessible name of the others. */
  readonly label: string;
}

export interface ClosableTabsProps {
  /** `null` while no tab is in front, for example while the add list shows. */
  readonly activeId: string | null;
  readonly addLabel: string;
  readonly ariaLabel: string;
  readonly className?: string;
  readonly closeLabel: (label: string) => string;
  /** Prefix of the element ids; see `getClosableTabId`. */
  readonly idPrefix: string;
  readonly items: readonly ClosableTabItem[];
  /** Leave out where nothing can be added. */
  readonly onAdd?: () => void;
  readonly onClose: (id: string) => void;
  readonly onSelect: (id: string) => void;
  readonly ref?: Ref<HTMLDivElement>;
}
