import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { publishPagePanelWidth } from './publish-page-panel-width.util';

function mountPanes(widths: { pane: number; panes: number }) {
  document.body.innerHTML =
    '<div data-shell-chrome="true"><div><section></section></div></div>';
  const shell = document.querySelector<HTMLElement>('[data-shell-chrome]');
  const pane = document.querySelector('section');
  if (!shell || !pane?.parentElement) {
    throw new Error('The panes did not mount');
  }
  Object.defineProperty(pane, 'offsetWidth', { get: () => widths.pane });
  Object.defineProperty(pane.parentElement, 'clientWidth', {
    get: () => widths.panes,
  });
  return {
    pane,
    published: () => shell.style.getPropertyValue('--shell-page-panel-width'),
  };
}

describe('publishPagePanelWidth', () => {
  let resize: () => void = () => {};

  beforeEach(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resize = callback;
        }
        disconnect() {
          resize = () => {};
        }
        observe() {}
      },
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('tells the shell the width of a pane beside the conversation, and follows a resize', () => {
    const widths = { pane: 420, panes: 1160 };
    const { pane, published } = mountPanes(widths);

    const stop = publishPagePanelWidth(pane);
    expect(published()).toBe('420px');

    widths.pane = 500;
    resize();
    expect(published()).toBe('500px');

    stop?.();
    expect(published()).toBe('');
  });

  it('publishes no width for a pane that fills the page', () => {
    const { pane, published } = mountPanes({ pane: 800, panes: 800 });
    publishPagePanelWidth(pane);
    expect(published()).toBe('0px');
  });

  it('does nothing outside the shell or without a pane', () => {
    const section = document.createElement('section');
    document.body.append(section);
    expect(publishPagePanelWidth(section)).toBeUndefined();
    expect(publishPagePanelWidth(null)).toBeUndefined();
  });
});
