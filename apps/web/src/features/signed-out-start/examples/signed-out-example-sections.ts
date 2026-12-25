import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { SignedOutExampleSection } from '../props/signed-out-examples.props';

/** Where each sidebar app opens for a visitor, and the page it stands for. */
export const SIGNED_OUT_EXAMPLE_SECTIONS: Record<
  SignedOutExampleSection,
  { appRoute: string; href: string }
> = {
  analytics: {
    appRoute: APP_ROUTES.ANALYTICS.OVERVIEW,
    href: APP_ROUTES.LOGIN_START_EXAMPLES.ANALYTICS,
  },
  library: {
    appRoute: APP_ROUTES.LIBRARY.OVERVIEW,
    href: APP_ROUTES.LOGIN_START_EXAMPLES.LIBRARY,
  },
  publishing: {
    appRoute: APP_ROUTES.PUBLISHING.CALENDAR,
    href: APP_ROUTES.LOGIN_START_EXAMPLES.CALENDAR,
  },
};

export function isSignedOutExampleSection(
  id: string,
): id is SignedOutExampleSection {
  return Object.hasOwn(SIGNED_OUT_EXAMPLE_SECTIONS, id);
}
