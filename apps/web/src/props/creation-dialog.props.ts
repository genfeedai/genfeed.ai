import type { ReactNode } from 'react';

export interface CreationDialogProps {
  /** The library to pick from: search, featured items, then the rest. */
  children: ReactNode;
  description: string;
  /** What to do when nothing in the library fits. */
  footerActions: ReactNode;
  footerDescription: string;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  title: string;
}
