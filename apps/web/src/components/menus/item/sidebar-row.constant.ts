import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { SHELL_CHROME_FOCUS_CLASS } from '@ui-constants/shell-chrome.constant';

/** One row of the app sidebar: its height, insets and focus ring. */
export const SIDEBAR_ROW_CLASS = cn(
  'group relative flex h-8 w-full flex-row items-center gap-2.5 rounded px-2.5 py-1.5 text-left transition-[background-color,color] duration-150',
  SHELL_CHROME_FOCUS_CLASS,
);
