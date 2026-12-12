/*
 * Field controls paint with semantic roles and ladder steps only. Placeholders
 * use `text-gray-800` (the placeholder step, AA on both canvases) so they read
 * quieter than typed text. Never `placeholder:text-muted`: that resolves
 * `--color-muted`, a *surface* step, and paints invisible placeholder text.
 */
/**
 * Compact control row height shared by toolbars, filter triggers, tabs, and
 * every field control. Lives in primitives (not `components/constants`) because
 * the package build compiles primitives without the components tree.
 */
export const controlHeightClassName = 'h-8';

/**
 * Focus on a text-entry field is the border lifting to `foreground/50`, never a
 * ring or an offset: the border stays 1px, so nothing outlines the field. The
 * 50% step keeps the border at 3:1 against the field fill in both themes. Every
 * text field (Input, Textarea, SearchBar, Select, pickers) composes this class;
 * `check:design-system` flags a field element that adds a ring back.
 *
 * Field text is 16px below `md`: iOS Safari and in-app browsers zoom the page
 * when a field under 16px takes focus. Desktop keeps the 14px density.
 */
export const fieldFocusClassName =
  'focus-visible:outline-hidden focus-visible:border-foreground/50';

export const fieldControlClassName = `flex h-8 w-full min-w-0 rounded-md border border-border bg-tertiary px-3 py-1.5 text-base md:text-sm text-foreground transition-[color,box-shadow,border-color,background-color] duration-200 placeholder:text-gray-800 ${fieldFocusClassName} disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50`;

export const fieldControlInputClassName =
  'file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground';

export const fieldControlTriggerClassName =
  'items-center justify-between gap-2 whitespace-nowrap [&>span]:line-clamp-1';

/**
 * Density and height of a field control. `md` is the default 32px row, `sm`
 * keeps that height with compact type and padding, `lg` is the 40px step for a
 * lead field such as a command search, and `touch` is a 44px tap target below
 * `md` for a phone-first form. Type classes start at `md:` so that text stays
 * 16px on phones and iOS does not zoom on focus.
 */
export type FieldControlSize = 'sm' | 'md' | 'lg' | 'touch';

export const fieldControlSizeClassNames: Record<FieldControlSize, string> = {
  lg: 'h-10 md:text-base',
  md: '',
  sm: 'px-2 md:text-xs',
  touch: 'h-11 md:h-8',
};

/**
 * A field with no chrome of its own, for a shell that already draws the border
 * and fill (InputGroup, a prompt bar, a menu row).
 */
export const fieldControlBareClassName =
  'rounded-none border-0 bg-transparent shadow-none';

/**
 * Floating menus sit on `bg-muted` — darker than elevated/tertiary.
 * `shadow-dropdown` owns the single inset hairline; consumers must not add a
 * CSS border on top of it.
 */
export const overlayMenuSurfaceClassName =
  'bg-muted text-foreground shadow-dropdown';

/**
 * Field menus are commonly opened from an already-portalled panel. Keep this
 * layer one step above panel/menu chrome (`z-[10001]`) so a Select or calendar
 * cannot be painted behind the surface that owns its trigger.
 */
export const fieldControlPopoverClassName = `z-[10002] rounded-xl ${overlayMenuSurfaceClassName}`;
