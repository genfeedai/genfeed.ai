import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { focusRingClassName } from '@ui/primitives/focus-ring';

// Media can be light or dark independently of the surrounding app theme.
export const MEDIA_ACTION_GROUP =
  'flex items-center gap-0.5 rounded-lg bg-black p-0.5 text-white shadow-border' /* design-system-allow-content-color -- media overlay */;

export const MEDIA_PLAYBACK_BUTTON = cn(
  focusRingClassName,
  '[&_svg]:pointer-events-none inline-flex size-9 items-center justify-center rounded-full bg-black text-white shadow-border hover:ring-2 hover:ring-white/60' /* design-system-allow-content-color -- media overlay */,
);

export const MEDIA_SELECTION = cn(
  focusRingClassName,
  'flex size-6 items-center justify-center rounded-md border border-white/60 bg-black text-white shadow-border' /* design-system-allow-content-color -- media overlay */,
);

// Keep adjacent review hit areas separate, including the micro button's padding.
export const MEDIA_REVIEW_BUTTONS = {
  approve:
    'after:inset-x-0 hover:bg-emerald-700 focus-visible:bg-emerald-700' /* design-system-allow-content-color -- media overlay */,
  reject:
    'after:inset-x-0 hover:bg-red-700 focus-visible:bg-red-700' /* design-system-allow-content-color -- media overlay */,
};
