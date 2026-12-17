import { captureException, init, setTag, withScope } from '@sentry/browser';
import {
  isProduction,
  isTest,
  websiteDomain,
} from '~services/environment.service';

const SENTRY_DSN = process.env.PLASMO_PUBLIC_SENTRY_DSN;

let isInitialized = false;

export function initializeErrorTracking(entrypoint: string): void {
  if (isInitialized || isTest || !isProduction || !SENTRY_DSN) {
    return;
  }

  init({
    dataCollection: {
      cookies: false,
      databaseQueryData: false,
      genAI: { inputs: false, outputs: false },
      graphQL: { document: false, variables: false },
      httpBodies: [],
      httpHeaders: {
        request: { deny: ['forwarded', '-ip', 'remote-', 'via', '-user'] },
        response: { deny: ['forwarded', '-ip', 'remote-', 'via', '-user'] },
      },
      queues: false,
      urlQueryParams: { deny: ['forwarded', '-ip', 'remote-', 'via', '-user'] },
      userInfo: false,
    },
    dsn: SENTRY_DSN,
    environment: process.env.PLASMO_PUBLIC_ENV || process.env.NODE_ENV,
    release: process.env.PLASMO_PUBLIC_APP_VERSION,
    tracesSampleRate: 0,
  });

  setTag('app', 'extension');
  setTag('entrypoint', entrypoint);
  setTag('website_domain', websiteDomain);

  isInitialized = true;
}

export function captureExtensionError(
  message: string,
  error?: unknown,
  context?: Record<string, unknown>,
): void {
  if (isTest || !isProduction) {
    return;
  }

  initializeErrorTracking('runtime');

  withScope((scope) => {
    scope.setLevel('error');
    scope.setContext('extension', context || {});
    scope.setTag('source', 'logger');

    if (error instanceof Error) {
      captureException(error);
      return;
    }

    captureException(new Error(message));
  });
}
