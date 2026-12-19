import { getConnectorsLandingPath } from '@genfeedai/contracts/constants/connectors-modal.constant';

const WEB_APP_URL = 'https://app.genfeed.ai';

/**
 * Pages the mobile app leaves to the web. The web app adds the workspace and
 * brand to these addresses. App Store rules: never link a page that sells
 * credits or a plan from here.
 */
export const WEB_LINKS = {
  analytics: `${WEB_APP_URL}/analytics`,
  socialAccounts: `${WEB_APP_URL}${getConnectorsLandingPath('socials')}`,
} as const;
