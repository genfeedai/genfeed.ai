import type {
  CardGap,
  CardPadding,
  CardTone,
  CardVariant,
} from '@genfeedai/contracts';
import type { TabItem, TabsProps } from '@genfeedai/contracts/interfaces';
import type { NavigationTab } from '@genfeedai/contracts/interfaces/ui/navigation.interface';
import type { IconComponent } from '@genfeedai/contracts/types/icon';
import type { HTMLAttributes, ReactNode, Ref } from 'react';

export interface CardProps
  extends Omit<
    HTMLAttributes<HTMLElement>,
    'children' | 'className' | 'id' | 'onClick' | 'title'
  > {
  ref?: Ref<HTMLElement>;
  /** One skeleton inside the frame while initial data is pending. */
  isLoading?: boolean;
  loadingLabel?: string;
  index?: number;
  variant?: CardVariant;
  /** Body padding. Defaults to `CardPadding.MD`. */
  padding?: CardPadding;
  /** Space between header, children and actions. Defaults to `CardGap.MD`. */
  gap?: CardGap;
  /** Element the surface renders as, for lists and landmarks. Defaults to `div`. */
  as?: 'div' | 'section' | 'article' | 'aside' | 'li';
  /** Coloured rule on the leading edge, for a section that reports a state. */
  tone?: CardTone;
  /** Centres the body content horizontally and its text. */
  isCentered?: boolean;
  /** Marks the card as the chosen one of a set (outlined in the primary colour). */
  isSelected?: boolean;
  /** Hover feedback for a card that is wrapped by a link rather than owning `onClick`. */
  isInteractive?: boolean;
  children?: ReactNode;
  actions?: ReactNode;
  headerAction?: ReactNode;
  /** Layout and position only (width, margin, overflow). Look comes from props. */
  className?: string;
  /** Layout only (flex direction, alignment, height). Padding and gap come from props. */
  bodyClassName?: string;
  icon?: IconComponent | ReactNode;
  iconWrapperClassName?: string;
  iconClassName?: string;
  id?: string;
  label?: ReactNode;
  labelAs?: 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
  isLabelWrapped?: boolean;
  /**
   * Keeps `label`, `description` and `headerAction` inside the surface. A
   * static panel with a title (`label` or `headerAction`) and a body puts the
   * header above the surface instead, like a collection section; set this for
   * a preview or tile whose title is part of what the card shows.
   */
  isHeaderInside?: boolean;
  description?: string;
  isDisabled?: boolean;
  /**
   * Toggle state of a clickable card (e.g. a selected filter tile), announced
   * as `aria-pressed`. Ignored when the card has no `onClick`.
   */
  isPressed?: boolean;
  onClick?: () => void;
  'data-testid'?: string;
}

export interface CardIconProps
  extends Omit<HTMLAttributes<HTMLElement>, 'children' | 'className'> {
  icon: IconComponent | ReactNode;
  /** `span` inside a button, link or other inline content. */
  as?: 'div' | 'span';
  /** Layout only once a tile prop is set. */
  className?: string;
  iconClassName?: string;
  label?: string;
  /** Tile props: passing any of them turns the wrapper into an icon tile. */
  tone?:
    | 'destructive'
    | 'info'
    | 'inverse'
    | 'muted'
    | 'neutral'
    | 'primary'
    | 'subtle'
    | 'success'
    | 'warning';
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl';
  shape?: 'rounded' | 'full';
  isBordered?: boolean;
}

interface ContainerBaseProps {
  label?: ReactNode;
  icon?: IconComponent | ReactNode;
  titleVisibility?: 'visible' | 'sr-only';
  /**
   * The top bar breadcrumb already names this page, so from `md` up the shell's
   * page header keeps the title for screen readers only. Phones have no
   * breadcrumb and still show it. Only for a page with no header controls: they
   * would be hidden with it.
   */
  isTitleInBreadcrumb?: boolean;
  activeTab?: string;
  onTabChange?: (tabId: string) => void;
  children: ReactNode;
  bodyClassName?: string;
  className?: string;
  fullWidth?: boolean;
  left?: ReactNode;
  /** Left-aligned module-bar tools such as search. Maps to SectionTopbar `leading`. */
  leading?: ReactNode;
  /**
   * Module-bar controls, then the primary action last. Secondary actions
   * (download, import) belong in `overflow`; Refresh belongs in `refresh`.
   */
  right?: ReactNode;
  /** The "..." menu (`SubbarOverflowMenu`): the first control of the module bar's right cluster. */
  overflow?: ReactNode;
  /**
   * Refresh control. SectionTopbar renders it right after the "..." menu and
   * before the tabs, so it sits in the same place on every page.
   */
  refresh?: ReactNode;
  /**
   * Keep the module bar pinned to the top of the scrolling canvas, and
   * publish its height as `--pinned-topbar-height` for sticky descendants. An
   * empty bar publishes nothing.
   */
  isTopbarPinned?: boolean;
  /** Row rendered inside the pinned module bar, under the filters. */
  topbarFooter?: ReactNode;
}

/**
 * `moduleChrome` declares, once per page, whether this route always uses
 * module-local chrome (`SectionTopbar`) — independent of whether `right` /
 * `tabs` / `headerTabs` / `leading` happen to be populated on a given
 * render.
 *
 * Without it, Container infers its layout from those props, which flips
 * structure (and reflows the page) whenever a page's loading, error, and
 * loaded states populate them differently — e.g. a detail shell that only
 * adds `headerTabs` once data has loaded. Pages with that shape should pass
 * the same `moduleChrome` value on every branch/render instead of relying
 * on the heuristic.
 *
 * Leave unset to keep the default heuristic, which is correct for pages
 * whose header content is naturally stable across their lifecycle.
 *
 * `moduleChrome={false}` cannot be combined with `tabs`/`headerTabs`: both
 * only ever render inside module-local chrome, so forcing the classic
 * layout would silently drop them. This is enforced at the type level
 * rather than left as a runtime footgun.
 */
export type ContainerProps = ContainerBaseProps &
  (
    | {
        moduleChrome?: true;
        tabs?: TabItem[] | NavigationTab[];
        headerTabs?: TabsProps;
      }
    | {
        moduleChrome: false;
        tabs?: undefined;
        headerTabs?: undefined;
      }
  );

export interface MarqueeRailProps {
  children: ReactNode;
  className?: string;
  /**
   * Space between items, in pixels. Applied inside each copy of the row rather
   * than as a class, because the seam only lands exactly when the gap is part
   * of a copy's own width.
   */
  gapPx?: number;
}
