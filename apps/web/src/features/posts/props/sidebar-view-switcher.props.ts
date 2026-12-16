import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

export interface SidebarView<TView extends string> {
  icon: LucideIcon;
  id: TView;
  label: string;
}

export interface SidebarViewSwitcherProps<TView extends string> {
  activeView: TView;
  ariaLabel: string;
  /** Extra actions placed after the view buttons. */
  children?: ReactNode;
  onViewChange: (view: TView) => void;
  testId?: string;
  views: readonly SidebarView<TView>[];
}
