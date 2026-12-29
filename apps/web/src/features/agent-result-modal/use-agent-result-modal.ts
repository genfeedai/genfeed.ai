'use client';

import {
  AGENT_RESULT_MODAL_PARAM,
  type AgentResultTarget,
  buildAgentResultModalHref,
  parseAgentResultTarget,
} from '@genfeedai/contracts/constants';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback } from 'react';

export interface AgentResultModalState {
  close: () => void;
  /** The open result, or `null` while closed. */
  target: AgentResultTarget | null;
}

/**
 * The result open over the conversation. It lives in the URL query, like
 * Settings and Connectors, so reload, Back and shared links work and the
 * conversation underneath stays mounted. The result cards open it.
 */
export function useAgentResultModal(): AgentResultModalState {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const searchString = searchParams.toString();
  const close = useCallback(
    () =>
      router.replace(buildAgentResultModalHref(pathname, searchString, null), {
        scroll: false,
      }),
    [pathname, router, searchString],
  );

  return {
    close,
    target: parseAgentResultTarget(searchParams.get(AGENT_RESULT_MODAL_PARAM)),
  };
}
