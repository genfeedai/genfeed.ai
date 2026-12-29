import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { isAgentOutputRoute } from './agent-output-routes';

/** `/agent` and the pages under it, where the conversation is the page. */
export function isAgentRoute(normalizedPathname: string): boolean {
  return (
    normalizedPathname === APP_ROUTES.AGENT.ROOT ||
    normalizedPathname.startsWith(`${APP_ROUTES.AGENT.ROOT}/`)
  );
}

/**
 * Pages whose side panel offers Chat: every page that does not already show
 * the conversation itself.
 */
export function isAgentDockRoute(normalizedPathname: string): boolean {
  return (
    !isAgentRoute(normalizedPathname) && !isAgentOutputRoute(normalizedPathname)
  );
}
