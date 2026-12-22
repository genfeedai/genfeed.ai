import { SHELL_CHROME_FOCUS_CLASS } from '@ui-constants/shell-chrome.constant';

/** Shared chrome for the extension's organization and brand switchers. */
export const SWITCHER_TRIGGER_CLASSNAME = `flex h-8 w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-2.5 text-left transition-colors duration-150 hover:bg-foreground/5 ${SHELL_CHROME_FOCUS_CLASS}`;

export const SWITCHER_TRIGGER_OPEN_CLASSNAME = 'bg-foreground/5';

export const SWITCHER_LABEL_CLASSNAME =
  'min-w-0 flex-1 truncate text-left text-sm font-semibold leading-5 text-foreground';

export const SWITCHER_CHEVRON_CLASSNAME =
  'size-3.5 flex-shrink-0 text-muted-foreground transition-transform duration-200';
