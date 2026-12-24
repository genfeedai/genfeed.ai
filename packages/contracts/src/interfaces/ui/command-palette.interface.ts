import type { ReactElement, ReactNode } from 'react';
import type { IconComponent } from '../../types/icon';

export interface ICommand {
  id: string;
  label: string;
  description?: string;
  /** A component, an emoji string, or an element a page already renders. */
  icon?: string | IconComponent | ReactElement;
  shortcut?: string[];
  keywords?: string[];
  category: CommandCategory;
  action: () => void | Promise<void>;
  condition?: () => boolean;
  priority?: number;
}

export type CommandCategory =
  | 'actions'
  | 'administration'
  | 'automation'
  | 'configuration'
  | 'content'
  | 'crm'
  | 'fleet'
  | 'generation'
  | 'help'
  | 'navigation'
  | 'page'
  | 'recent'
  | 'search'
  | 'settings';

export interface ICommandGroup {
  category: CommandCategory;
  label: string;
  commands: ICommand[];
}

export interface ICommandPaletteState {
  isOpen: boolean;
  query: string;
  selectedIndex: number;
  commands: ICommand[];
  filteredCommands: ICommand[];
  recentCommands: string[];
}

export interface ICommandPaletteContext {
  state: ICommandPaletteState;
  open: () => void;
  close: () => void;
  toggle: () => void;
  setQuery: (query: string) => void;
  executeCommand: (commandId: string) => void;
  registerCommands: (commands: readonly ICommand[]) => string[];
  unregisterCommands: (commandIds: readonly string[]) => void;
  selectNext: () => void;
  selectPrevious: () => void;
}

export interface ICommandPaletteProviderProps {
  children: ReactNode;
  /** Runs instead of opening the palette, from its button or its shortcut. */
  onOpen?: () => void;
}

export interface ICommandPaletteProps {
  maxResults?: number;
  placeholder?: string;
  noResultsMessage?: string;
  className?: string;
}

export interface ICommandPaletteItemProps {
  command: ICommand;
  isSelected: boolean;
  onClick: () => void;
}
