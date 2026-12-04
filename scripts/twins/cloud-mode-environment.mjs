import {
  fakePassword,
  fakeStripePublishableKey,
  fakeStripeSecretKey,
} from '../../packages/utils/test-secrets/fake-secrets.ts';

/**
 * Cloud mode makes the API and workers require a credential for every
 * provider it can call. The twins answer for those providers, so the values
 * only have to pass validation; nothing here is a real credential.
 */
const PLACEHOLDER_NAMES = [
  'ARGIL_WEBHOOK_SECRET',
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'ELEVENLABS_API_KEY',
  'FACEBOOK_APP_ID',
  'FACEBOOK_APP_SECRET',
  'GOOGLE_OAUTH_CLIENT_ID',
  'GOOGLE_OAUTH_CLIENT_SECRET',
  'HEYGEN_KEY',
  'INSTAGRAM_APP_ID',
  'INSTAGRAM_APP_SECRET',
  'KLINGAI_KEY',
  'KLINGAI_SECRET',
  'LEONARDO_KEY',
  'NEWS_API_KEY',
  'OPENROUTER_API_KEY',
  'REPLICATE_KEY',
  'REPLICATE_WEBHOOK_SIGNING_SECRET',
  'TIKTOK_CLIENT_KEY',
  'TIKTOK_CLIENT_SECRET',
  'TWITTER_BEARER_TOKEN',
  'TWITTER_CLIENT_ID',
  'TWITTER_CLIENT_SECRET',
  'TWITTER_CONSUMER_KEY',
  'TWITTER_CONSUMER_SECRET',
];

/** @param {{ apiOrigin: string, appOrigin: string }} origins */
export function cloudModeEnvironment({ apiOrigin, appOrigin }) {
  const placeholders = Object.fromEntries(
    PLACEHOLDER_NAMES.map((name) => [name, `twin-${name.toLowerCase()}`]),
  );
  return {
    ...placeholders,
    // No mail service runs here, so sign-up must not wait for a verification
    // email. The peer services below are checked at boot and never fatal.
    ALLOW_EMAIL_VERIFICATION_WITHOUT_MAILER: 'true',
    // The storage twin answers for any region of S3; the bucket is the one the CDN serves.
    AWS_REGION: 'us-west-1',
    AWS_S3_BUCKET: 'cdn.genfeed.ai',
    FACEBOOK_API_VERSION: 'v26.0',
    FACEBOOK_GRAPH_URL: 'https://graph.facebook.com',
    FACEBOOK_REDIRECT_URI: `${appOrigin}/oauth/facebook`,
    // The key the API and the files service share for internal calls.
    GENFEEDAI_API_KEY: `twin-${fakePassword()}`,
    GENFEEDAI_API_PUBLIC_URL: apiOrigin,
    GENFEEDAI_API_URL: apiOrigin,
    GENFEEDAI_APP_URL: appOrigin,
    GENFEEDAI_MICROSERVICES_FILES_URL: 'http://127.0.0.1:3021',
    GENFEEDAI_MICROSERVICES_MCP_URL: 'http://127.0.0.1:3022',
    GENFEEDAI_MICROSERVICES_NOTIFICATIONS_URL: 'http://127.0.0.1:3023',
    GENFEEDAI_MCP_PUBLIC_URL: `${appOrigin}/mcp`,
    GENFEEDAI_WEBHOOKS_URL: apiOrigin,
    INSTAGRAM_API_VERSION: 'v26.0',
    INSTAGRAM_GRAPH_URL: 'https://graph.facebook.com',
    INSTAGRAM_REDIRECT_URI: `${appOrigin}/oauth/instagram`,
    NEWS_API_URL: 'https://newsapi.org/v2/everything',
    SENTRY_DSN: 'https://twin@sentry.invalid/1',
    // Error reports are not a flow under test; keep them from leaving the stack.
    SENTRY_ENABLED: 'false',
    SENTRY_ENVIRONMENT: 'twins',
    STRIPE_PUBLISHABLE_KEY: fakeStripePublishableKey(),
    STRIPE_SECRET_KEY: fakeStripeSecretKey(),
    TOKEN_ENCRYPTION_KEY: 'twins-hermetic-token-encryption-key-0123456789',
    TWITTER_REDIRECT_URI: `${appOrigin}/oauth/twitter`,
    YOUTUBE_REDIRECT_URI: `${appOrigin}/oauth/youtube`,
  };
}
