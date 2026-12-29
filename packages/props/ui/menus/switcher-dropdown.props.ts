import type { IconComponent } from '@genfeedai/contracts/types/icon';
import type { ReactNode } from 'react';

export interface SwitcherDropdownTrailingAction {
  ariaLabel: string;
  href?: string;
  icon: IconComponent;
  onAction: () => void;
  target?: '_blank' | '_self';
}

export interface SwitcherDropdownItem {
  id: string;
  label: string;
  isActive: boolean;
  /** Keep this row pinned above alphabetically sorted items. */
  isPinned?: boolean;
  /** Optional icon rendered in place of the avatar when no logo applies. */
  icon?: IconComponent;
  imageUrl?: string;
  /** Icons at the end of the row, in order. They show on hover. */
  trailingActions?: SwitcherDropdownTrailingAction[];
  /**
   * Rows nested under this one. The row then opens and closes them instead of
   * being chosen, and only one row of the menu is open at a time.
   */
  children?: SwitcherDropdownItem[];
  /** Named rows after the nested ones, e.g. New brand. */
  childActions?: SwitcherDropdownTrailingAction[];
}

/** One titled list in the menu, e.g. Brands. */
export interface SwitcherDropdownSection {
  /** Icons beside the title, e.g. New brand. */
  actions?: SwitcherDropdownTrailingAction[];
  emptyMessage?: string;
  id: string;
  isLoading?: boolean;
  items: SwitcherDropdownItem[];
  label: string;
}

export interface SwitcherDropdownProps {
  /** One list without a title. For several, use `sections`. */
  items?: SwitcherDropdownItem[];
  sections?: SwitcherDropdownSection[];
  renderTrigger: (state: { isOpen: boolean; isDisabled: boolean }) => ReactNode;
  /**
   * `sectionId` is set when the menu has `sections`, `parentId` when the row is
   * nested under another.
   */
  onSelect: (id: string, sectionId?: string, parentId?: string) => void;
  onOpenChange?: (isOpen: boolean) => void;
  /** Called when an item's image fails to load (e.g. an expired signed URL). */
  onImageError?: () => void;
  isDisabled?: boolean;
  isLoading?: boolean;
  emptyMessage?: string;
  minWidth?: number;
  className?: string;
  hasSearch?: boolean;
  searchPlaceholder?: string;
}
