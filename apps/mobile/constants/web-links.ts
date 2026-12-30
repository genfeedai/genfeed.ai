import {
  APP_ROUTES,
  DISCOVERY_TOPICS_HREF,
} from '@genfeedai/contracts/constants';
import { getSettingsLandingPath } from '@genfeedai/contracts/constants/settings-modal.constant';

const WEB_APP_URL = 'https://app.genfeed.ai';

/**
 * Pages the mobile app leaves to the web. The web app adds the workspace and
 * brand to these addresses. App Store rules: never link a page that sells
 * credits or a plan from here.
 */
export const WEB_LINKS = {
  analytics: `${WEB_APP_URL}/analytics`,
  approvals: `${WEB_APP_URL}${APP_ROUTES.PUBLISHING.APPROVALS}`,
  socialAccounts: `${WEB_APP_URL}${getSettingsLandingPath('brand/accounts')}`,
  trends: `${WEB_APP_URL}${DISCOVERY_TOPICS_HREF}`,
} as const;

/** A thread on the web, for what the app cannot show or do. */
export function threadWebLink(threadId: string): string {
  return `${WEB_APP_URL}/agent/${encodeURIComponent(threadId)}`;
}
