/**
 * Security headers for the web app.
 *
 * The Content-Security-Policy is enforced in production. It was written from
 * a code inventory and then tightened from report-only violations, because the
 * app loads user media and embeds from many hosts. Violations still go to
 * `/api/csp-report`, so a host the policy misses shows up as a Sentry warning.
 *
 * The policy is static (no nonce). A per-request nonce forces every page to
 * render dynamically, which would defeat `cacheComponents` and partial
 * prefetching, so inline bootstrap scripts (runtime config, theme, Next's own
 * payload) are allowed with `'unsafe-inline'` until they can be hashed.
 */

const HTTP_SCHEME_PATTERN = /^http/;

const CSP_REPORT_PATH = '/api/csp-report';

interface SecurityHeader {
  key: string;
  value: string;
}

interface ContentSecurityPolicyOptions {
  /** Origins the browser may fetch from beyond Genfeed's own hosts. */
  connectOrigins?: readonly (string | undefined)[];
  /**
   * Origins that serve media the app shows, beyond https. A self-hosted install
   * serves files from its own host, usually over plain http.
   */
  mediaOrigins?: readonly (string | undefined)[];
}

const POSTHOG_ORIGINS = [
  'https://eu.i.posthog.com',
  'https://eu-assets.i.posthog.com',
];

// Google Tag Manager and the Google Ads conversion tags it fires. The loader
// is a script; the tags report to these hosts. Consent Mode keeps them from
// setting cookies until a consent mechanism grants storage.
const GOOGLE_TAG_MANAGER_ORIGIN = 'https://www.googletagmanager.com';

const GOOGLE_TAG_SCRIPT_ORIGINS = [
  GOOGLE_TAG_MANAGER_ORIGIN,
  'https://www.googleadservices.com',
  'https://googleads.g.doubleclick.net',
];

const GOOGLE_TAG_CONNECT_ORIGINS = [
  ...GOOGLE_TAG_SCRIPT_ORIGINS,
  'https://*.google-analytics.com',
  'https://*.analytics.google.com',
  'https://www.google.com',
  'https://stats.g.doubleclick.net',
  // Named by production reports for connect-src: the Ads tags the loader
  // fires also report to these two hosts.
  'https://ad.doubleclick.net',
  'https://pagead2.googlesyndication.com',
];

const SENTRY_ORIGINS = ['https://*.ingest.sentry.io', 'https://*.sentry.io'];

const GENFEED_ORIGINS = ['https://*.genfeed.ai'];

// Cloudflare Turnstile guards sign-up: its script loads from this origin and
// it renders inside a frame served from it. Sentry reports from production
// named it for both `script-src-elem` and `frame-src`.
const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';

// Production reports show a runtime fetch of font files from this origin.
const FONT_FILE_ORIGIN = 'https://fonts.gstatic.com';

const EMBED_ORIGINS = [
  'https://www.youtube.com',
  'https://www.youtube-nocookie.com',
  'https://www.tiktok.com',
  'https://www.instagram.com',
];

function toOrigin(value: string | undefined): string | null {
  if (!value?.trim()) {
    return null;
  }

  try {
    return new URL(value.trim()).origin;
  } catch {
    return null;
  }
}

function toWebSocketOrigin(origin: string): string {
  return origin.replace(HTTP_SCHEME_PATTERN, 'ws');
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

function buildContentSecurityPolicy(
  options: ContentSecurityPolicyOptions = {},
): string {
  const configuredOrigins = (options.connectOrigins ?? []).flatMap((value) => {
    const origin = toOrigin(value);
    return origin ? [origin, toWebSocketOrigin(origin)] : [];
  });

  const mediaSources = unique(
    (options.mediaOrigins ?? []).flatMap((value) => {
      const origin = toOrigin(value);
      return origin ? [origin] : [];
    }),
  );

  const connectSources = unique([
    "'self'",
    ...GENFEED_ORIGINS,
    'wss://*.genfeed.ai',
    ...configuredOrigins,
    ...POSTHOG_ORIGINS,
    ...GOOGLE_TAG_CONNECT_ORIGINS,
    ...SENTRY_ORIGINS,
    // Direct-to-storage uploads use presigned bucket URLs.
    'https://*.amazonaws.com',
    'https://*.cloudfront.net',
    FONT_FILE_ORIGIN,
  ]);

  const directives: Array<[string, readonly string[]]> = [
    ['default-src', ["'self'"]],
    [
      'script-src',
      [
        "'self'",
        "'unsafe-inline'",
        ...POSTHOG_ORIGINS,
        ...GOOGLE_TAG_SCRIPT_ORIGINS,
        TURNSTILE_ORIGIN,
        'blob:',
      ],
    ],
    ['style-src', ["'self'", "'unsafe-inline'"]],
    // Generated and imported media come from provider CDNs the app does not
    // control, so images and media stay open to https until reports show the
    // real set.
    ['img-src', ["'self'", 'data:', 'blob:', 'https:', ...mediaSources]],
    ['media-src', ["'self'", 'blob:', 'data:', 'https:', ...mediaSources]],
    ['font-src', ["'self'", 'data:']],
    ['connect-src', connectSources],
    [
      'frame-src',
      [...EMBED_ORIGINS, TURNSTILE_ORIGIN, GOOGLE_TAG_MANAGER_ORIGIN],
    ],
    ['worker-src', ["'self'", 'blob:']],
    ['manifest-src', ["'self'"]],
    ['object-src', ["'none'"]],
    ['base-uri', ["'self'"]],
    ['form-action', ["'self'"]],
    ['frame-ancestors', ["'self'"]],
    ['report-uri', [CSP_REPORT_PATH]],
  ];

  return directives
    .map(([name, sources]) => `${name} ${sources.join(' ')}`)
    .join('; ');
}

/**
 * Headers that are safe to enforce today: they do not depend on which hosts
 * the app talks to. Camera and microphone stay available to the app itself
 * (voice and video recording); everything else powerful is off.
 */
function buildEnforcedSecurityHeaders(): SecurityHeader[] {
  return [
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    {
      key: 'Permissions-Policy',
      value:
        'camera=(self), microphone=(self), geolocation=(), usb=(), serial=(), bluetooth=(), hid=()',
    },
  ];
}

export function buildSecurityHeaders(
  options: ContentSecurityPolicyOptions & { isProduction: boolean },
): SecurityHeader[] {
  const headers = buildEnforcedSecurityHeaders();

  // Next's dev runtime needs eval and inline HMR scripts; reporting them would
  // only add noise.
  if (options.isProduction) {
    headers.push({
      key: 'Content-Security-Policy',
      value: buildContentSecurityPolicy(options),
    });
  }

  return headers;
}
