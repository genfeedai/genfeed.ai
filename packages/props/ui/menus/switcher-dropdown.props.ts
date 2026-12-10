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
  trailingAction?: SwitcherDropdownTrailingAction;
  /** Rendered after `trailingAction`, in order. */
  extraTrailingActions?: SwitcherDropdownTrailingAction[];
}

export interface SwitcherDropdownFooterAction {
  label: string;
  onAction: () => void;
  icon?: IconComponent;
}

export interface SwitcherDropdownProps {
  items: SwitcherDropdownItem[];
  renderTrigger: (state: { isOpen: boolean; isDisabled: boolean }) => ReactNode;
  onSelect: (id: string) => void;
  onOpenChange?: (isOpen: boolean) => void;
  /** Called when an item's image fails to load (e.g. an expired signed URL). */
  onImageError?: () => void;
  isDisabled?: boolean;
  footerAction?: SwitcherDropdownFooterAction;
  footerActions?: SwitcherDropdownFooterAction[];
  isLoading?: boolean;
  emptyMessage?: string;
  minWidth?: number;
  className?: string;
  hasSearch?: boolean;
  searchPlaceholder?: string;
}
