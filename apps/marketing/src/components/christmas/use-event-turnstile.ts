'use client';

import { useCallback, useRef } from 'react';

const TURNSTILE_SCRIPT_SRC =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const TURNSTILE_SITE_KEY =
  process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() || undefined;
const TURNSTILE_TOKEN_TIMEOUT_MS = 15_000;

interface TurnstileApi {
  execute: (widgetId: string) => void;
  remove: (widgetId: string) => void;
  render: (
    container: HTMLElement,
    options: {
      appearance: 'interaction-only';
      callback: (token: string) => void;
      'error-callback': () => void;
      execution: 'execute';
      sitekey: string;
    },
  ) => string | undefined;
}

let turnstileApiPromise: Promise<TurnstileApi | null> | null = null;

function readTurnstileApi(): TurnstileApi | null {
  return (window as unknown as { turnstile?: TurnstileApi }).turnstile ?? null;
}

function loadTurnstileApi(): Promise<TurnstileApi | null> {
  if (turnstileApiPromise) {
    return turnstileApiPromise;
  }
  turnstileApiPromise = new Promise<TurnstileApi | null>((resolve) => {
    const existing = readTurnstileApi();
    if (existing) {
      resolve(existing);
      return;
    }
    const script = document.createElement('script');
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.onload = () => resolve(readTurnstileApi());
    script.onerror = () => {
      // A blocked script must be retryable on the next submit.
      turnstileApiPromise = null;
      resolve(null);
    };
    document.head.appendChild(script);
  });
  return turnstileApiPromise;
}

/**
 * An invisible Cloudflare Turnstile token for the public upload and resend
 * calls. With no site key configured it resolves to undefined and the server
 * skips the check the same way. A token works once, so every call renders and
 * removes its own widget: nothing stays on the page or needs cleaning up.
 */
export function useEventTurnstile(): () => Promise<string | undefined> {
  const isPending = useRef(false);

  return useCallback(async () => {
    if (!TURNSTILE_SITE_KEY || isPending.current) {
      return undefined;
    }
    isPending.current = true;
    try {
      const turnstile = await loadTurnstileApi();
      if (!turnstile) {
        return undefined;
      }
      const container = document.createElement('div');
      container.style.cssText =
        'position:fixed;bottom:24px;left:50%;transform:translateX(-50%);z-index:2147483647';
      document.body.appendChild(container);
      let widgetId: string | undefined;
      try {
        const token = await new Promise<string | undefined>((resolve) => {
          const timeout = window.setTimeout(
            () => resolve(undefined),
            TURNSTILE_TOKEN_TIMEOUT_MS,
          );
          const settle = (value: string | undefined) => {
            window.clearTimeout(timeout);
            resolve(value);
          };
          widgetId = turnstile.render(container, {
            appearance: 'interaction-only',
            callback: (value) => settle(value),
            'error-callback': () => settle(undefined),
            execution: 'execute',
            sitekey: TURNSTILE_SITE_KEY,
          });
          if (widgetId) {
            turnstile.execute(widgetId);
          } else {
            settle(undefined);
          }
        });
        return token;
      } finally {
        if (widgetId) {
          turnstile.remove(widgetId);
        }
        container.remove();
      }
    } finally {
      isPending.current = false;
    }
  }, []);
}
