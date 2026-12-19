'use client';

import {
  APP_ROUTES,
  CREATIVE_TOOL_PARAM,
  type CreativeTool,
  type CreativeToolProject,
  getCreativeToolPath,
  parseCreativeToolParam,
  withCreativeToolParam,
} from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useMemo } from 'react';
import { normalizeProtectedPathname } from '@/lib/navigation/operator-shell';

export interface CreativeToolPanelState {
  /** The project open beside the conversation, or `null` while closed. */
  project: CreativeToolProject | null;
  /**
   * Open beside the conversation, as a new history entry so Back closes it.
   * Away from a conversation it goes to the tool's own page.
   */
  open: (tool: CreativeTool, projectId: string) => void;
  close: () => void;
}

/**
 * A creative tool opens on the right of a conversation and lives in the URL
 * query, so a reload, Back and a shared link all work. Only conversation pages
 * show it: the tools' own pages already pair the tool with the agent.
 */
export function useCreativeToolPanel(): CreativeToolPanelState {
  const pathname = usePathname();
  const { push, replace } = useRouter();
  const { activeHref } = useOrgUrl();
  const searchParams = useSearchParams();
  const searchString = searchParams.toString();
  const value = searchParams.get(CREATIVE_TOOL_PARAM);
  const appPath = normalizeProtectedPathname(pathname);
  const isConversation =
    appPath === APP_ROUTES.AGENT.ROOT ||
    appPath.startsWith(`${APP_ROUTES.AGENT.ROOT}/`);
  const project = useMemo(
    () => (isConversation ? parseCreativeToolParam(value) : null),
    [isConversation, value],
  );

  const open = useCallback(
    (tool: CreativeTool, projectId: string) => {
      const next = { projectId, tool };
      if (!isConversation) {
        push(activeHref(getCreativeToolPath(next)));
        return;
      }
      push(`${pathname}?${withCreativeToolParam(searchString, next)}`, {
        scroll: false,
      });
    },
    [activeHref, isConversation, pathname, push, searchString],
  );
  const close = useCallback(() => {
    const query = withCreativeToolParam(searchString, null);
    replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }, [pathname, replace, searchString]);

  return useMemo(() => ({ close, open, project }), [close, open, project]);
}
