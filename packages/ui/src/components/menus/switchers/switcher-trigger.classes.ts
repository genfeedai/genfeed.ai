import { hoverRevealClassName } from '@ui/styles/hover-reveal';
import { SHELL_CHROME_FOCUS_CLASS } from '@ui-constants/shell-chrome.constant';

/**
 * Shared chrome for org + brand labeled switchers so the topbar / sidebar
 * header don't drift (different px, gap, avatar size, label weight).
 */
export const SWITCHER_TRIGGER_CLASSNAME = `flex h-8 w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-2.5 text-left transition-colors duration-150 hover:bg-foreground/5 ${SHELL_CHROME_FOCUS_CLASS}`;

export const SWITCHER_TRIGGER_OPEN_CLASSNAME = 'bg-foreground/5';

export const SWITCHER_LABEL_CLASSNAME =
  'min-w-0 flex-1 truncate text-left text-sm font-semibold leading-5 text-foreground';

export const SWITCHER_CHEVRON_CLASSNAME =
  'size-3.5 flex-shrink-0 text-muted-foreground transition-transform duration-200';

/**
 * One shell for brand trigger + clear — single chip, not two boxes.
 * Hover/open fill lives on the shell; inner buttons stay transparent.
 * `group` enables hover-reveal for the clear control.
 */
export const SWITCHER_COMPOSITE_SHELL_CLASSNAME =
  'group relative flex h-8 w-full min-w-0 items-center rounded-md transition-colors duration-150 hover:bg-foreground/5';

/** Trigger segment inside the composite shell (no own hover fill). */
export const SWITCHER_COMPOSITE_TRIGGER_CLASSNAME = `flex h-8 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-l-md px-2.5 text-left ${SHELL_CHROME_FOCUS_CLASS}`;

/**
 * Clear segment — no second bordered control.
 * Fine-pointer: takes the chevron's place while the chip is hovered / focused /
 * open, so the hidden control keeps no room from the brand's name.
 * Below `md` the compact chip is only its avatar, so the clear sits beside it.
 * Touch / no-hover: always visible (can't rely on hover).
 */
export const SWITCHER_COMPOSITE_CLEAR_CLASSNAME = [
  'flex h-8 w-7 flex-shrink-0 items-center justify-center rounded-r-md border-l',
  'text-muted-foreground transition-[opacity,color,background-color,border-color] duration-150',
  'hover:bg-foreground/5 hover:text-foreground',
  SHELL_CHROME_FOCUS_CLASS,
  'disabled:cursor-not-allowed disabled:opacity-50',
  'border-foreground/10',
  '[@media(hover:hover)]:border-transparent md:[@media(hover:hover)]:absolute md:[@media(hover:hover)]:right-0',
].join(' ');

/** Chevron inside the composite shell: gives way to the clear segment. */
export const SWITCHER_COMPOSITE_CHEVRON_CLASSNAME =
  '[@media(hover:hover)]:group-hover:opacity-0 [@media(hover:hover)]:group-focus-within:opacity-0';

/** Force clear visible (e.g. dropdown open) on fine-pointer devices. */
export const SWITCHER_COMPOSITE_CLEAR_VISIBLE_CLASSNAME = hoverRevealClassName({
  isOpen: true,
});
