import { DesktopCliAgentRequestError } from './cli-agent-runtime-request.util';
import {
  DESKTOP_SESSION_REQUIRED_MESSAGE,
  DesktopCloudResponseError,
} from './cloud.service';

/** One short line for the log. Whoever writes it redacts it. */
export function describeForLog(error: unknown): string {
  const message = error instanceof Error ? error.message : 'unknown error';
  return message.replace(/\s+/g, ' ').slice(0, 300);
}

/**
 * What the member reads when Genfeed refused or missed a request about their
 * conversation: what happened and what to do next. Every other error already
 * says so in its own words.
 */
export function toMemberFacingError(error: unknown): unknown {
  const message = describeCloudFailure(error);
  return message ? new DesktopCliAgentRequestError(message) : error;
}

function describeCloudFailure(error: unknown): string | null {
  if (error instanceof DesktopCloudResponseError) {
    if (error.status === 401) {
      return 'Your Genfeed sign-in on this computer is no longer valid. Sign out, sign in again, then try again.';
    }
    if (error.status === 403) {
      return 'Your Genfeed sign-in on this computer cannot use this conversation. Check that you are still a member of its organization, then sign out and sign in again.';
    }
    if (error.status === 404) {
      return 'Genfeed could not find this conversation. It may have been deleted, or you may have left its organization. Open another conversation or start a new one.';
    }
    if (error.status === 429) {
      return 'Too many requests were sent to Genfeed. Wait a minute, then try again.';
    }
    return error.status >= 500
      ? 'Genfeed is not answering right now. Wait a moment, then try again.'
      : null;
  }
  if (
    error instanceof Error &&
    error.message === DESKTOP_SESSION_REQUIRED_MESSAGE
  ) {
    return 'Sign in to Genfeed in Desktop first, then try again.';
  }
  // What fetch throws when there is no connection, or no answer in time.
  return error instanceof Error &&
    (error.name === 'TimeoutError' || error.message === 'fetch failed')
    ? 'Genfeed could not be reached. Check your internet connection, then try again.'
    : null;
}
