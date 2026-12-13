import type {
  OrganizationModuleAccess,
  OrganizationModuleId,
  OrganizationModulePreferences,
  ReleaseItemId,
} from '@genfeedai/contracts/constants';
import type {
  AppRailItemConfig,
  AppRailNavigationEvent,
  AppRailNavigationItem,
  AppRailNavigationVia,
  AppRailReorderEvent,
  AppRailSurface,
} from '@genfeedai/contracts/interfaces/ui/app-rail.interface';
import type {
  FocusEvent,
  MouseEvent,
  PointerEvent,
  ReactNode,
  RefObject,
} from 'react';

interface AppRailNavigationTarget {
  announcement?: string;
  href: string;
}

/** Count pill on one rail item, e.g. unread Messages conversations. */
interface AppRailBadge {
  count: number;
  kind?: 'count' | 'dot';
  /** Accessible description of the count, already localized. */
  label: string;
}

export interface AppRailProps {
  /** The organization's Apps page, linked from the More menu's header. */
  appsHref?: string;
  /** Verified organization preferences for the daily loop. Null waits for settings; undefined is a neutral reusable surface. */
  modulePreferences?: OrganizationModulePreferences | null;
  /**
   * Organization access per module for launcher apps (#5502). Null waits for
   * settings, so launcher apps stay hidden; undefined is a neutral surface.
   */
  moduleAccess?: Readonly<
    Partial<Record<OrganizationModuleId, OrganizationModuleAccess>>
  > | null;
  /**
   * Whether the organization sees each release-only rail app (the Agent app).
   * Null waits for settings, so those apps stay hidden; undefined is a neutral
   * surface.
   */
  releaseVisibility?: Readonly<Partial<Record<ReleaseItemId, boolean>>> | null;
  /** The member's installed apps here. Undefined is a neutral surface. */
  installedAppIds?: readonly string[];
  surface?: AppRailSurface;
  onNavigationEvent?: (event: AppRailNavigationEvent) => void;
  /** Called after a member moves an app, by drag, keyboard or the customize dialog. */
  onReorderEvent?: (event: AppRailReorderEvent) => void;
  /** Count pills keyed by app id; a missing or zero count renders nothing. */
  badges?: Readonly<Partial<Record<string, AppRailBadge>>>;
  /** Selected brand context used by brand-aware apps when the current route is org-scoped. */
  brandAwareSlug?: string;
  brandSlug?: string;
  /** Full pathname used to highlight the app whose product root owns the route. */
  currentPath?: string;
  /**
   * First-asset unlock gate. When true, the gated sections (workspace, library,
   * analytics) render a lock affordance and route to the agent instead of the
   * section. Passed down from the app shell's access state.
   */
  isAssetGateLocked?: boolean;
  /** Pinned above the apps, e.g. the organization avatar (Slack workspace icon). */
  header?: ReactNode;
  /** Pinned at the very bottom, below Admin: Help and the account avatar. */
  footer?: ReactNode;
  /** Called when an app link is activated, e.g. to close the mobile drawer. */
  onNavigate?: () => void;
  orgSlug: string;
  preservedSearch?: string;
  /** Application-owned resolver for trusted shell launches. */
  resolveNavigation?: (href: string) => AppRailNavigationTarget;
  /** Admin chrome: the rail lists admin categories instead of the app loop. */
  isAdminChrome?: boolean;
  /**
   * Onboarding: every app is off until the member finishes, and hovering one
   * shows its preview saying so. The footer's own links decide for themselves.
   */
  isOnboarding?: boolean;
  /** Include platform-admin navigation for users with platform access. */
  showAdmin?: boolean;
  /**
   * Launcher apps the signed-in user pinned onto the rail, in pin order.
   * Unknown, uninstalled and unavailable ids are ignored.
   */
  pinnedAppIds?: readonly string[];
  /**
   * The member's saved rail order over core and pinned apps. Empty keeps the
   * default order; apps it does not list follow in default order.
   */
  railAppOrder?: readonly string[];
  /**
   * Core apps the member took off the rail. They wait in the More menu until
   * pinned back.
   */
  hiddenAppIds?: readonly string[];
  /**
   * Saves a new rail order (drag in the rail or the item menu). Without it the
   * rail is not reorderable.
   */
  onRailAppOrderChange?: (order: readonly string[]) => void;
  /**
   * Pins or unpins an app: from an item's context menu or the More menu. Without
   * it the rail offers no unpin.
   */
  onTogglePin?: (appId: string) => void;
  /**
   * Opens the Admin app somewhere else, e.g. the system browser, instead of
   * navigating inside this shell. Receives the Admin path.
   */
  onOpenAdminExternally?: (href: string) => void;
}

export interface AppRailMoreProps {
  /** The open app: the More button takes the active fill while it waits inside the menu. */
  activeAppId?: string | null;
  /** The Apps page, linked from the menu's header; without it there is no header. */
  appsHref?: string;
  /** Count pills keyed by app id, so an unread count is not lost behind More. */
  badges?: AppRailProps['badges'];
  /** The Apps page is open: the More button takes the active fill. */
  isAppsActive?: boolean;
  /** Apps that already hold a rail slot: they need no pin. */
  isPinned?: (appId: string) => boolean;
  /** Apps the member can open that do not fit on the rail, or are not on it. */
  items: readonly AppRailNavigationItem[];
  onOpen: (item: AppRailNavigationItem) => void;
  onTogglePin?: (appId: string) => void;
}

export interface AppRailItemMenuProps {
  /** The rail item the menu was opened on, and where; null while closed. */
  target: {
    item: AppRailNavigationItem;
    x: number;
    y: number;
  } | null;
  /** Where the item sits in the rail, and how many items the rail holds. */
  index: number;
  total: number;
  isReorderable: boolean;
  onClose: () => void;
  /**
   * Called when the menu closes by keyboard or by choosing an action, so focus
   * can land on a surviving rail item instead of being lost.
   */
  onRestoreFocus: (item: AppRailNavigationItem) => void;
  onMove: (item: AppRailNavigationItem, delta: -1 | 1) => void;
  /** Without it the menu offers no unpin. */
  onUnpin?: (item: AppRailNavigationItem) => void;
}

export interface TopbarAppsMenuProps {
  /** Falls back to the organization resolved from the URL. */
  orgSlug?: string;
}

export interface AppRailItemProps {
  app: AppRailItemConfig;
  badge?: AppRailBadge;
  href: string;
  isActive: boolean;
  /** Onboarding: the item only shows its preview and never navigates. */
  isDisabled?: boolean;
  isLocked: boolean;
  /** The hover preview carries the label, so the item needs no tooltip. */
  hasPreview?: boolean;
  label: string;
  description: string;
  shortcut?: string[];
  onNavigateStart: (event: MouseEvent<HTMLElement>) => void;
}

export interface UseAppRailNavigationOptions {
  items: readonly AppRailNavigationItem[];
  surface: AppRailSurface;
  isDesktop: boolean;
  commandLabel: (label: string) => string;
  navigate: (item: AppRailNavigationItem, via: AppRailNavigationVia) => void;
}

export interface AppProtectedRailProps {
  brandSlug?: string;
  isAdminChrome?: boolean;
  /** Injected by AppLayout into the drawer copy. */
  onNavigate?: () => void;
  orgSlug?: string;
}

/** One rail app that can open a hover preview. */
export interface AppRailPreviewApp {
  description: string;
  href: string;
  id: string;
  label: string;
  shortcut?: string;
}

/** What a preview body receives: where the app opens. */
export interface AppRailPreviewContentProps {
  href: string;
}

export interface UseAppRailPreviewOptions {
  /** The active app has no preview; its own page is the preview. */
  activeAppId?: string;
  apps: readonly AppRailPreviewApp[];
  /** Off while the rail is a drawer, in admin chrome or while dragging. */
  isEnabled: boolean;
  /** Onboarding: the preview only says the app opens once onboarding is done. */
  isOnboarding?: boolean;
  navRef: RefObject<HTMLElement | null>;
}

export interface UseAppRailPreviewResult {
  /** Closes the preview now, e.g. when an item is clicked. */
  close: () => void;
  flyout: ReactNode;
  /** Handlers for the rail's `nav`; one set serves every item. */
  navProps: {
    onBlurCapture: (event: FocusEvent<HTMLElement>) => void;
    onFocusCapture: (event: FocusEvent<HTMLElement>) => void;
    onPointerLeave: (event: PointerEvent<HTMLElement>) => void;
    onPointerOver: (event: PointerEvent<HTMLElement>) => void;
  };
}
