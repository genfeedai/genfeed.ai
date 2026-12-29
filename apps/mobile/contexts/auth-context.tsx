import type { IPhoneSignInClaim } from '@genfeedai/contracts/interfaces';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  type MobileAuthUser,
  mobileAuthService,
} from '@/services/auth.service';
import { notificationsService } from '@/services/notifications.service';

interface MobileAuthContextValue {
  getToken: () => Promise<string | null>;
  isLoaded: boolean;
  isSignedIn: boolean;
  refreshSession: () => Promise<void>;
  signInWithEmail: (input: {
    email: string;
    password: string;
  }) => Promise<void>;
  signInWithApple: () => Promise<boolean>;
  signInWithComputer: (
    claim: IPhoneSignInClaim,
    signal: AbortSignal,
  ) => Promise<boolean>;
  signInWithGoogle: () => Promise<boolean>;
  signOut: () => Promise<void>;
  user: MobileAuthUser | null;
}

const MobileAuthContext = createContext<MobileAuthContextValue | null>(null);

export function MobileAuthProvider({ children }: { children: ReactNode }) {
  const [cookieHeader, setCookieHeader] = useState<string | null>(null);
  const [isLoaded, setIsLoaded] = useState(false);
  const [user, setUser] = useState<MobileAuthUser | null>(null);
  // Identifies the current session. Sign-in and sign-out replace it, so async
  // work that started under an older session can tell it was superseded.
  const sessionEpochRef = useRef(0);

  const refreshSession = useCallback(async () => {
    if (!cookieHeader) {
      setUser(null);
      return;
    }

    const epoch = sessionEpochRef.current;
    const isCurrent = () => sessionEpochRef.current === epoch;
    const refreshedUser = await mobileAuthService.refreshSession(
      cookieHeader,
      isCurrent,
    );
    if (isCurrent()) {
      setUser(refreshedUser);
    }
  }, [cookieHeader]);

  // use-effect-audit: ignore abortable restore of the stored session
  useEffect(() => {
    const abortController = new AbortController();
    const epoch = sessionEpochRef.current;
    const isCurrent = () =>
      !abortController.signal.aborted && sessionEpochRef.current === epoch;

    const loadStoredSession = async () => {
      try {
        const stored = await mobileAuthService.getStoredSession();
        if (!isCurrent()) {
          return;
        }

        setCookieHeader(stored.cookieHeader);
        setUser(stored.user);

        if (stored.cookieHeader) {
          const refreshedUser = await mobileAuthService.refreshSession(
            stored.cookieHeader,
            isCurrent,
          );
          if (isCurrent()) {
            setUser(refreshedUser);
          }
        }
      } catch {
        // A newer sign-in or sign-out owns the stored session now.
        if (isCurrent()) {
          await mobileAuthService.clearStoredSession();
          if (isCurrent()) {
            setCookieHeader(null);
            setUser(null);
          }
        }
      } finally {
        if (!abortController.signal.aborted) {
          setIsLoaded(true);
        }
      }
    };

    loadStoredSession();

    return () => {
      abortController.abort();
    };
  }, []);

  const getToken = useCallback(async () => {
    if (!cookieHeader) {
      return null;
    }

    const epoch = sessionEpochRef.current;

    try {
      return await mobileAuthService.getJwt(cookieHeader);
    } catch {
      if (sessionEpochRef.current === epoch) {
        await mobileAuthService.clearStoredSession();
        if (sessionEpochRef.current === epoch) {
          setCookieHeader(null);
          setUser(null);
        }
      }
      return null;
    }
  }, [cookieHeader]);

  const signInWithEmail = useCallback(
    async (input: { email: string; password: string }) => {
      sessionEpochRef.current += 1;
      const result = await mobileAuthService.signInWithEmail(input);
      setCookieHeader(result.cookieHeader);
      setUser(result.user);
    },
    [],
  );

  const signInWithApple = useCallback(async () => {
    const epoch = ++sessionEpochRef.current;
    const result = await mobileAuthService.signInWithApple();
    if (!result || sessionEpochRef.current !== epoch) return false;
    setCookieHeader(result.cookieHeader);
    setUser(result.user);
    return true;
  }, []);

  const signInWithGoogle = useCallback(async () => {
    const epoch = ++sessionEpochRef.current;
    const result = await mobileAuthService.signInWithGoogle();
    if (!result || sessionEpochRef.current !== epoch) return false;
    setCookieHeader(result.cookieHeader);
    setUser(result.user);
    return true;
  }, []);

  const signInWithComputer = useCallback(
    async (claim: IPhoneSignInClaim, signal: AbortSignal) => {
      const epoch = ++sessionEpochRef.current;
      const result = await mobileAuthService.signInWithComputer(
        claim,
        signal,
        () => sessionEpochRef.current === epoch,
      );
      if (!result || sessionEpochRef.current !== epoch) return false;
      setCookieHeader(result.cookieHeader);
      setUser(result.user);
      return true;
    },
    [],
  );

  const signOut = useCallback(async () => {
    sessionEpochRef.current += 1;
    if (cookieHeader && notificationsService.getDeviceToken()) {
      try {
        const authToken = await mobileAuthService.getJwt(cookieHeader);
        if (authToken) {
          await notificationsService.unregisterToken(authToken);
        }
      } catch {
        // Best-effort unregister; sign-out must still complete offline or with expired tokens.
      }
    }
    await mobileAuthService.signOut(cookieHeader);
    setCookieHeader(null);
    setUser(null);
  }, [cookieHeader]);

  const value = useMemo<MobileAuthContextValue>(
    () => ({
      getToken,
      isLoaded,
      isSignedIn: Boolean(cookieHeader && user),
      refreshSession,
      signInWithEmail,
      signInWithApple,
      signInWithComputer,
      signInWithGoogle,
      signOut,
      user,
    }),
    [
      cookieHeader,
      getToken,
      isLoaded,
      refreshSession,
      signInWithEmail,
      signInWithApple,
      signInWithComputer,
      signInWithGoogle,
      signOut,
      user,
    ],
  );

  return (
    <MobileAuthContext.Provider value={value}>
      {children}
    </MobileAuthContext.Provider>
  );
}

export function useMobileAuth(): MobileAuthContextValue {
  const value = useContext(MobileAuthContext);

  if (!value) {
    throw new Error('useMobileAuth must be used within MobileAuthProvider');
  }

  return value;
}
