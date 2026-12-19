/** A place in the sidebar the open page draws its own list into. */
export interface WorkspaceNavPanelPortalTarget {
  element: HTMLElement;
  /** Closes the phone drawer the place is in; absent on desktop. */
  onClose?: VoidFunction;
}
