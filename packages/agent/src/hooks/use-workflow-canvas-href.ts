import {
  AGENT_RESULT_MODAL_PARAM,
  APP_ROUTES,
  CONNECTORS_MODAL_PARAM,
  parseScopedAppPath,
  SETTINGS_MODAL_PARAM,
  WORKFLOW_CANVAS_MODAL_PARAM,
} from '@genfeedai/contracts/constants';
import { usePathname, useSearchParams } from 'next/navigation';

const WORKFLOW_PAGE_PATTERN = new RegExp(
  `^((?:/[^/]+/[^/]+)?)${APP_ROUTES.AUTOMATION.WORKFLOWS}/([^/?#]+)/?$`,
);
/** Pages under Workflows that are not a saved workflow. */
const NOT_A_WORKFLOW = new Set(['new', 'templates']);

/** The canvas shows workflows of the organization and brand it opens in. */
function isSameScope(hrefScope: string, pathname: string): boolean {
  if (!hrefScope) {
    return true;
  }
  const target = parseScopedAppPath(hrefScope);
  const current = parseScopedAppPath(pathname);

  return (
    target.orgSlug === current.orgSlug &&
    (!target.brandSlug ||
      !current.brandSlug ||
      target.brandSlug === current.brandSlug)
  );
}

/**
 * Turns a link to a workflow's page into one that opens its canvas over the
 * conversation. Every other link comes back unchanged.
 */
export function useWorkflowCanvasHref(): (href: string) => string {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  return (href) => {
    const [, scope = '', workflowId = ''] =
      WORKFLOW_PAGE_PATTERN.exec(href) ?? [];
    if (
      !workflowId ||
      NOT_A_WORKFLOW.has(workflowId) ||
      !isSameScope(scope, pathname)
    ) {
      return href;
    }

    // One modal at a time.
    const params = new URLSearchParams(searchParams?.toString() ?? '');
    params.delete(AGENT_RESULT_MODAL_PARAM);
    params.delete(CONNECTORS_MODAL_PARAM);
    params.delete(SETTINGS_MODAL_PARAM);
    params.set(WORKFLOW_CANVAS_MODAL_PARAM, workflowId);

    return `${pathname}?${params.toString()}`;
  };
}
