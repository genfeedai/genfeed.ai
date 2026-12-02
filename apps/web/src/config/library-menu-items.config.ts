import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { MenuItemConfig } from '@genfeedai/contracts/interfaces/ui/menu-config.interface';
import {
  AtSign,
  Download,
  Gauge,
  LibraryBig,
  MessageSquareText,
} from 'lucide-react';

/**
 * Library pages that list assets. Type, Starred, Recent and shelves are query
 * filters on All assets (`/library/assets?type=image`), not pages of their own,
 * so the sidebar never lists them.
 *
 * @see .agents/memory/feedback_library_information_architecture.md
 */
export const LIBRARY_ASSET_ROUTES = [
  APP_ROUTES.LIBRARY.ASSETS,
  APP_ROUTES.LIBRARY.VOICES,
  APP_ROUTES.LIBRARY.CAPTIONS,
] as const;

/**
 * Library destinations (#5502): Overview, Assets, Imported, References and
 * Prompts.
 *
 * Recent, Starred, generation state and Trash are views picked from the asset
 * browser toolbar (`/library/assets?starred=true`, `/library/trash`, ...), so
 * every one of them lights up Assets, which lists generated output only. Imported
 * lists what was uploaded or imported. References are the reusable identities
 * (characters today) that generations reference by name.
 */
export const LIBRARY_PLACE_MENU_ITEMS: MenuItemConfig[] = [
  {
    group: '',
    href: APP_ROUTES.LIBRARY.OVERVIEW,
    isExactMatch: true,
    label: 'Overview',
    matchPaths: [APP_ROUTES.LIBRARY.OVERVIEW, APP_ROUTES.LIBRARY.ROOT],
    outline: Gauge,
    solid: Gauge,
  },
  {
    group: '',
    href: APP_ROUTES.LIBRARY.ASSETS,
    label: 'Assets',
    // Trash, Voices and Captions are the same browser's views, so they light
    // up Assets rather than a nav row of their own.
    matchPaths: [...LIBRARY_ASSET_ROUTES, APP_ROUTES.LIBRARY.TRASH],
    outline: LibraryBig,
    solid: LibraryBig,
  },
  {
    group: '',
    href: APP_ROUTES.LIBRARY.IMPORTED,
    label: 'Imported',
    outline: Download,
    solid: Download,
  },
  {
    group: '',
    href: APP_ROUTES.LIBRARY.REFERENCES,
    label: 'References',
    outline: AtSign,
    solid: AtSign,
  },
  {
    group: '',
    href: APP_ROUTES.LIBRARY.PROMPTS,
    label: 'Prompts',
    outline: MessageSquareText,
    solid: MessageSquareText,
  },
];

/**
 * Library navigation, flattened for the shell.
 *
 * Folders stay a live tree under these links. Shelves and Trash are the
 * browser's status filter, so they are not navigation.
 */
export const LIBRARY_MENU_ITEMS: MenuItemConfig[] = [
  ...LIBRARY_PLACE_MENU_ITEMS,
];
