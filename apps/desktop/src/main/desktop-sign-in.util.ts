import type {
  IDesktopSession,
  IDesktopSignInProgress,
} from '@genfeedai/contracts/desktop';
import type { DesktopAuthCallbackResult } from './session.service';

interface DesktopSignInSteps {
  /** Exchanges the browser's one-time code for a stored desktop login. */
  exchange: () => Promise<DesktopAuthCallbackResult>;
  /** Opens the app at the page the sign-in started from. */
  openApp: (session: IDesktopSession, continuation?: string) => Promise<void>;
  reportAppLoadFailure: (error: unknown) => Promise<void>;
  reportProgress: (progress: IDesktopSignInProgress) => void;
  /** Publishes the login, or its absence, to the rest of the shell. */
  syncSession: () => Promise<void>;
}

/**
 * Finishes a sign-in the browser handed back. The page learns that it started
 * before the first network request, and learns of a failed exchange; a login
 * that worked but whose app did not load goes to the failure screen instead,
 * because the sign-in page is already gone by then.
 */
export async function completeDesktopSignIn({
  exchange,
  openApp,
  reportAppLoadFailure,
  reportProgress,
  syncSession,
}: DesktopSignInSteps): Promise<DesktopAuthCallbackResult> {
  reportProgress({ status: 'signing-in' });
  const result = await exchange();
  await syncSession();

  if (!result.isOk) {
    reportProgress({ message: result.error.message, status: 'failed' });
    return result;
  }

  try {
    await openApp(result.session, result.continuation);
  } catch (error) {
    await reportAppLoadFailure(error);
  }
  return result;
}
