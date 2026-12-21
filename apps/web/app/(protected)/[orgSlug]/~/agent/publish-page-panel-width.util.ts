const WIDTH_PROPERTY = '--shell-page-panel-width';

/**
 * A ref for the agent page's own right column. It tells the shell how wide the
 * column is, so the top bar's page controls end where the conversation does.
 * Shown alone (narrow windows, or expanded) the column is the page: no width.
 */
export function publishPagePanelWidth(
  pane: HTMLElement | null,
): (() => void) | undefined {
  const shell = pane?.closest<HTMLElement>('[data-shell-chrome="true"]');
  const panes = pane?.parentElement;
  if (!pane || !panes || !shell) {
    return undefined;
  }

  const publish = () => {
    const isBesideAgent = pane.offsetWidth < panes.clientWidth;
    shell.style.setProperty(
      WIDTH_PROPERTY,
      `${isBesideAgent ? pane.offsetWidth : 0}px`,
    );
  };
  publish();
  const observer = new ResizeObserver(publish);
  observer.observe(pane);
  observer.observe(panes);

  return () => {
    observer.disconnect();
    shell.style.removeProperty(WIDTH_PROPERTY);
  };
}
