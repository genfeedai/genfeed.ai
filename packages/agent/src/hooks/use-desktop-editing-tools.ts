'use client';

import { getGenfeedDesktopBridge } from '@genfeedai/agent/utils/desktop-bridge.util';
import type { IDesktopEditingTool } from '@genfeedai/contracts/desktop';
import { useCallback, useEffect, useState } from 'react';

export interface DesktopEditingToolsState {
  /** Tools that are missing or too old. */
  attention: IDesktopEditingTool[];
  hasFailed: boolean;
  /** False outside Desktop and in a Desktop build that cannot check tools. */
  isSupported: boolean;
  isLoading: boolean;
  refresh: () => void;
  tools: IDesktopEditingTool[];
}

/**
 * The programs local edits need (ffmpeg, the Genfeed CLI, ...) and which ones
 * this computer lacks. Empty outside Genfeed Desktop.
 */
export function useDesktopEditingTools(): DesktopEditingToolsState {
  const [state, setState] = useState<{
    hasFailed: boolean;
    isLoading: boolean;
    tools: IDesktopEditingTool[];
  }>({ hasFailed: false, isLoading: true, tools: [] });
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => {
    setState((current) => ({ ...current, isLoading: true }));
    setRevision((current) => current + 1);
  }, []);

  // use-effect-audit: ignore abortable desktop bridge tool load
  useEffect(() => {
    void revision;
    const bridge = getGenfeedDesktopBridge();
    if (!bridge || typeof bridge.app.detectEditingTools !== 'function') {
      setState({ hasFailed: false, isLoading: false, tools: [] });
      return;
    }

    const controller = new AbortController();
    void bridge.app
      .detectEditingTools()
      .then((readiness) => {
        if (!controller.signal.aborted) {
          setState({
            hasFailed: false,
            isLoading: false,
            tools: readiness.tools,
          });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setState({ hasFailed: true, isLoading: false, tools: [] });
        }
      });

    return () => controller.abort();
  }, [revision]);

  const bridge = getGenfeedDesktopBridge();

  return {
    ...state,
    isSupported:
      bridge !== null && typeof bridge.app.detectEditingTools === 'function',
    attention: state.tools.filter((tool) => tool.status !== 'found'),
    refresh,
  };
}
