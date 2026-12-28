'use client';

import {
  DEFAULT_THEME,
  isThemePreference,
  THEME_STORAGE_KEY,
} from '@genfeedai/contracts/constants';
import type { AppProvidersProps } from '@genfeedai/props/providers/app-providers.props';
import { QueryClientProvider } from '@tanstack/react-query';
import { DialogWindowBridge } from '@ui/primitives/dialog';
import { Toaster } from '@ui/primitives/toaster';
import { TooltipProvider } from '@ui/primitives/tooltip';
import { ThemeStorageBootstrapScript } from '@ui/theme/ThemeBootstrapScript';
import { ThemeProvider, useTheme } from 'next-themes';
import { lazy, Suspense, useState, useSyncExternalStore } from 'react';
import { makeQueryClient } from '@/components/providers/query-client';
import ThemeCookieSync from '@/components/providers/ThemeCookieSync';
import FormModEnterSubmit from './FormModEnterSubmit';

// Browser-only tools. They mount after hydration through React.lazy instead of
// next/dynamic({ ssr: false }): the dynamic form asks React for a browser-only
// render (`browser()`), which Next's instant-navigation validation reports as
// "Could not validate `instant`" on every route in development, and Turbopack
// fails to write the /login endpoint with "Parent client reference not found
// for next/dynamic import" (#12487).
const LazyModalErrorDebug = lazy(
  () => import('@ui/modals/system/error-debug/ModalErrorDebug'),
);

// Devtools load only in development, which keeps ~50KB out of the prod bundle.
const showQueryDevtools =
  process.env.NODE_ENV === 'development' &&
  process.env.NEXT_PUBLIC_PLAYWRIGHT_TEST !== 'true';

const LazyReactQueryDevtools = lazy(() =>
  import('@tanstack/react-query-devtools').then((mod) => ({
    default: mod.ReactQueryDevtools,
  })),
);

const subscribeToNothing = () => () => undefined;

// False during the server render and hydration, true once the client owns the
// tree, without an effect.
function useHasMounted(): boolean {
  return useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false,
  );
}

function AppToaster() {
  const { theme } = useTheme();

  return <Toaster theme={isThemePreference(theme) ? theme : DEFAULT_THEME} />;
}

export default function AppProviders({
  children,
  initialTheme,
  disableTransitionOnChange = true,
  enableSystem = true,
  includeLazyModalErrorDebug = true,
  includeToaster = true,
  nonce,
  storageKey = THEME_STORAGE_KEY,
}: AppProvidersProps) {
  const [queryClient] = useState(makeQueryClient);
  const hasMounted = useHasMounted();

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeStorageBootstrapScript nonce={nonce} storageKey={storageKey} />
      <ThemeProvider
        attribute="data-theme"
        enableSystem={enableSystem}
        defaultTheme={initialTheme}
        storageKey={storageKey}
        disableTransitionOnChange={disableTransitionOnChange}
        nonce={nonce}
      >
        <ThemeCookieSync storageKey={storageKey} />
        <FormModEnterSubmit />
        <TooltipProvider>
          {children}
          {includeToaster ? <AppToaster /> : null}
          {includeLazyModalErrorDebug && hasMounted ? (
            <Suspense fallback={null}>
              <DialogWindowBridge>
                <LazyModalErrorDebug />
              </DialogWindowBridge>
            </Suspense>
          ) : null}
        </TooltipProvider>
      </ThemeProvider>
      {showQueryDevtools && hasMounted ? (
        <Suspense fallback={null}>
          <LazyReactQueryDevtools initialIsOpen={false} />
        </Suspense>
      ) : null}
    </QueryClientProvider>
  );
}
