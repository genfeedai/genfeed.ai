import { ButtonSize, ComponentSize } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';

export const QUICK_ACTION_BUTTON_SIZE_MAP = {
  [ComponentSize.LG]: ButtonSize.LG,
  [ComponentSize.MD]: ButtonSize.DEFAULT,
  [ComponentSize.SM]: ButtonSize.SM,
} as const;

/**
 * Base styling for quick-action controls that cannot render `QuickActionButton`
 * — dropdown triggers own their popover wiring and the overflow menu needs a
 * ref for portal positioning, so they render `ButtonVariant.UNSTYLED` and
 * borrow the shared base from here instead of re-declaring it per surface.
 *
 * Radius matches `QuickActionButton` (`rounded-md`). Quick actions are square
 * on every surface — never re-introduce a pill here or at a call site.
 */
export const QUICK_ACTION_TRIGGER_CLASS = cn(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap font-medium',
  'text-muted-foreground hover:bg-hover hover:text-foreground',
  'focus-visible:outline-hidden',
  'focus-visible:bg-hover focus-visible:text-foreground',
  'data-[state=open]:bg-hover data-[state=open]:text-foreground',
  'disabled:pointer-events-none disabled:opacity-50',
  '[&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0',
  'rounded-md transition-[background-color,color] duration-300 motion-reduce:transition-none',
);

export const QUICK_ACTION_TRIGGER_SIZE_CLASS = 'h-8 px-3 text-xs';

export const QUICK_ACTION_MENU_TRIGGER_SIZE_CLASSES = {
  [ComponentSize.LG]: 'h-9 w-9 p-0 text-sm',
  [ComponentSize.MD]: 'h-8 w-8 p-0 text-xs',
  [ComponentSize.SM]: 'h-8 w-8 p-0 text-xs',
} as const;

/**
 * Compact 28px square trigger used on masonry media overlays, with a vertical
 * hit-area expansion so touch targets reach 40px without overlapping adjacent
 * controls horizontally.
 */
export const QUICK_ACTION_COMPACT_TRIGGER_CLASS = cn(
  'relative size-7 p-0 text-white hover:bg-white/20 hover:text-white focus-visible:bg-white/20 focus-visible:text-white data-[state=open]:bg-white/20 data-[state=open]:text-white' /* design-system-allow-content-color -- media overlay */,
  "after:absolute after:-inset-y-1.5 after:-inset-x-0.5 after:content-['']",
);
