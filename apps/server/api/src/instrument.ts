import { isClientAbortedRequest } from '@api/helpers/utils/client-aborted-request/client-aborted-request.util';
import { getSentryConfig, redactEventUrls } from '@libs/config/sentry.config';
import {
  continueIncomingTraceparent,
  registerSpanRequestContext,
} from '@libs/tracing/span-request-context';
import { init } from '@sentry/nestjs';

const BOT_PROBE_PATTERNS = [
  /\.php$/i,
  /\.env/i,
  /wp-includes/i,
  /wp-admin/i,
  /wordpress/i,
  /\.xml$/i,
  /\.asp$/i,
];

const env =
  // biome-ignore lint/style/noProcessEnv: runs before the Nest container exists, so no ConfigService yet
  process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV || 'development';

const config = getSentryConfig({ serviceName: 'api' });

if (config) {
  init({
    ...config,
    beforeSend(event, hint) {
      // Drop bot/scanner probe errors (404s on .php, .env, wp-*, etc.)
      const url = String(
        event.request?.url || event.tags?.url || event.transaction || '',
      );
      if (url.includes('/email-performance/click/')) return null;
      if (BOT_PROBE_PATTERNS.some((p) => p.test(url))) {
        return null;
      }

      // Drop uploads the client abandoned mid-body (API-GENFEED-AI-89)
      if (isClientAbortedRequest(hint.originalException)) {
        return null;
      }

      // Drop EADDRINUSE from non-production (local dev port conflicts)
      if (env !== 'production') {
        const message = event.exception?.values?.[0]?.value || '';
        if (message.includes('EADDRINUSE')) {
          return null;
        }
      }

      return redactEventUrls(event);
    },
    integrations: [],
  });
  registerSpanRequestContext();
  continueIncomingTraceparent();
}
