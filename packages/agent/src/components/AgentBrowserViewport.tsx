'use client';

import { getDesktopBrowser } from '@genfeedai/agent/hooks/use-desktop-browser';
import type { IDesktopBrowserBounds } from '@genfeedai/contracts/desktop';
import type { ReactElement } from 'react';

const SYNC_INTERVAL_MS = 150;
/** Where the frame is probed for a dialog or menu on top of it. */
const PROBE_POSITIONS = [0.02, 0.25, 0.5, 0.75, 0.98];

/** Where the page may be drawn, or null while something covers the frame. */
function measure(frame: HTMLElement): IDesktopBrowserBounds | null {
  const { height, width, x, y } = frame.getBoundingClientRect();
  if (height < 1 || width < 1) return null;
  const isCovered = PROBE_POSITIONS.some((left) =>
    PROBE_POSITIONS.some((top) => {
      const hit = document.elementFromPoint(x + width * left, y + height * top);
      return hit !== null && !frame.contains(hit);
    }),
  );
  return isCovered ? null : { height, width, x, y };
}

/** Keeps the native page on the frame until the frame leaves the document. */
function followFrame(frame: HTMLDivElement): (() => void) | undefined {
  const browser = getDesktopBrowser();
  if (!browser) return;

  let last = '';
  const sync = (): void => {
    const bounds = measure(frame);
    const next = JSON.stringify(bounds);
    if (next === last) return;
    last = next;
    void browser.setBounds(bounds).catch(() => undefined);
  };
  const observer = new ResizeObserver(sync);
  observer.observe(frame);
  const timer = setInterval(sync, SYNC_INTERVAL_MS);
  sync();

  return () => {
    clearInterval(timer);
    observer.disconnect();
    void browser.setBounds(null).catch(() => undefined);
  };
}

/**
 * The part of the window where Electron draws the page. The page is a native
 * view above everything React renders, so it steps aside whenever a dialog,
 * menu or tooltip needs that space.
 */
export function AgentBrowserViewport(): ReactElement {
  return (
    <div
      className="min-h-0 flex-1 bg-card"
      data-testid="agent-browser-viewport"
      ref={followFrame}
    />
  );
}
