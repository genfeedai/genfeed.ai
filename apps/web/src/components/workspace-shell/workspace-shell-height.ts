/**
 * The shell fills the space the top bar, banner and page header leave, at every
 * width. A height taken from the screen instead would not count the header, and
 * the bottom of the page would sit below the screen on phones.
 */
export const WORKSPACE_SHELL_HEIGHT_CLASSES = {
  frame: 'flex min-h-0 flex-1 flex-col',
  regions: 'min-h-0 flex-1',
} as const;
