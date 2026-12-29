import {
  DarkTheme,
  DefaultTheme,
  ThemeProvider as NavigationThemeProvider,
  Slot,
  useSegments,
} from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useEffect, useMemo } from 'react';
import { Platform } from 'react-native';
import { MobileAuthProvider, useMobileAuth } from '@/contexts/auth-context';
import { GuestProvider } from '@/contexts/guest-context';
import { MobileThemeProvider, useMobileTheme } from '@/contexts/theme-context';
import { fetchUpcoming } from '@/hooks/use-schedule';
import { clearPushBadge, startPushSession } from '@/services/push-session';
import { syncWidget } from '@/services/schedule-widget';
import { sentryService } from '@/services/sentry.service';

sentryService.init();
void SplashScreen.preventAutoHideAsync();

function AppInitializer() {
  const { getToken, isSignedIn, user, isLoaded } = useMobileAuth();
  const [area] = useSegments();
  // The entry and login screens replace themselves after sign-in, which would
  // drop a screen that a notification opened on top of them.
  const isInApp = isSignedIn && Boolean(area) && area !== '(public)';

  // use-effect-audit: ignore syncs the signed-in user to Sentry
  useEffect(() => {
    if (isSignedIn && user) {
      sentryService.setUser({
        email: user.email ?? undefined,
        id: user.id,
        organizationId: user.organizationId ?? undefined,
      });
    } else {
      sentryService.setUser(null);
    }
  }, [isSignedIn, user]);

  // use-effect-audit: ignore syncs device services with the signed-in session
  useEffect(() => {
    if (!isLoaded) return;
    if (!isSignedIn || !user?.id) {
      clearPushBadge();
      if (Platform.OS === 'ios') syncWidget();
      return;
    }
    if (!isInApp) return;

    const abortController = new AbortController();

    if (Platform.OS === 'ios') {
      void getToken()
        .then((token) =>
          token && !abortController.signal.aborted
            ? fetchUpcoming(token, undefined, abortController.signal)
            : undefined,
        )
        .catch(() => {});
    }
    const stopPushSession = startPushSession(getToken);

    return () => {
      abortController.abort();
      stopPushSession();
    };
  }, [isInApp, isLoaded, isSignedIn, user?.id, getToken]);

  return null;
}

function ThemedApplication() {
  const { colors, resolvedTheme } = useMobileTheme();
  const navigationTheme = useMemo(() => {
    const baseTheme = resolvedTheme === 'dark' ? DarkTheme : DefaultTheme;

    return {
      ...baseTheme,
      colors: {
        ...baseTheme.colors,
        background: colors.bgPrimary,
        border: colors.bgBorder,
        card: colors.bgSecondary,
        notification: colors.error,
        primary: colors.primary,
        text: colors.textPrimary,
      },
    };
  }, [colors, resolvedTheme]);

  // use-effect-audit: ignore sets the system UI color and hides the splash screen
  useEffect(() => {
    const abortController = new AbortController();

    const presentApplication = async () => {
      try {
        await SystemUI.setBackgroundColorAsync(colors.bgPrimary);
      } finally {
        // A newer run (the color changed) hides the splash after its own paint.
        if (!abortController.signal.aborted) {
          await SplashScreen.hideAsync().catch(() => undefined);
        }
      }
    };

    void presentApplication();

    return () => {
      abortController.abort();
    };
  }, [colors.bgPrimary]);

  return (
    <NavigationThemeProvider value={navigationTheme}>
      <StatusBar style={resolvedTheme === 'dark' ? 'light' : 'dark'} />
      <AppInitializer />
      <GuestProvider>
        <Slot />
      </GuestProvider>
    </NavigationThemeProvider>
  );
}

export default function RootLayout() {
  return (
    <MobileAuthProvider>
      <MobileThemeProvider>
        <ThemedApplication />
      </MobileThemeProvider>
    </MobileAuthProvider>
  );
}
