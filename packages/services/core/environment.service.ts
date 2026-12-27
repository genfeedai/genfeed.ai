import { isCloudDeployment } from '@genfeedai/config/deployment';
import {
  CLOUD_QUALITY_IMAGE_MODEL_KEY,
  CLOUD_QUALITY_VIDEO_MODEL_KEY,
  DEFAULT_THEME,
  getSettingsLandingPath,
  isThemePreference,
  LOWEST_COST_IMAGE_MODEL_KEY,
  LOWEST_COST_VIDEO_MODEL_KEY,
  shouldUseLowestCostModelDefaults,
  type ThemePreference,
} from '@genfeedai/contracts/constants';

const TRAILING_SLASHES_PATTERN = /\/+$/;

const LOCAL_DEVELOPMENT_HOSTNAMES = new Set([
  '127.0.0.1',
  '::1',
  'genfeed.localhost',
  'localhost',
]);

function isLocalDevelopmentHostname(hostname: string): boolean {
  return (
    LOCAL_DEVELOPMENT_HOSTNAMES.has(hostname) ||
    hostname.endsWith('.genfeed.localhost')
  );
}

type DesktopEnvironmentOverrides = Partial<{
  apiEndpoint: string;
  appEndpoint: string;
  appName: 'desktop';
  authEndpoint: string;
  cdnUrl: string;
  websiteEndpoint: string;
  wsEndpoint: string;
}>;

declare global {
  var __GENFEED_DESKTOP_ENV__: DesktopEnvironmentOverrides | undefined;
}

const getDesktopEnvironmentOverrides = (): DesktopEnvironmentOverrides => {
  if (typeof globalThis === 'undefined') {
    return {};
  }

  return globalThis.__GENFEED_DESKTOP_ENV__ ?? {};
};

const getOptionalEnv = (value: string | undefined): string | undefined => {
  const trimmed = value?.trim();

  return trimmed ? trimmed : undefined;
};

export const EnvironmentService = {
  get apiEndpoint(): string {
    return (
      getDesktopEnvironmentOverrides().apiEndpoint ||
      process.env.NEXT_PUBLIC_API_ENDPOINT ||
      'https://api.genfeed.ai/v1'
    );
  },

  get managedCreditsApiEndpoint(): string {
    // Fall back to the app's configured API endpoint (local in dev, cloud in
    // prod) rather than a hardcoded production URL. The managed-checkout route
    // is served by the same API as everything else, so hardcoding prod made
    // local/self-hosted browsers issue a cross-origin POST to api.genfeed.ai
    // that fails with "Failed to fetch". Explicit overrides still win.
    return (
      process.env.NEXT_PUBLIC_GENFEED_MANAGED_CREDITS_API_ENDPOINT ||
      process.env.NEXT_PUBLIC_GENFEED_MANAGED_API_ENDPOINT ||
      this.apiEndpoint
    );
  },

  get mcpEndpoint(): string {
    const configuredEndpoint = getOptionalEnv(
      process.env.NEXT_PUBLIC_MCP_ENDPOINT,
    );

    if (configuredEndpoint) {
      return configuredEndpoint.replace(TRAILING_SLASHES_PATTERN, '');
    }

    return isCloudDeployment()
      ? 'https://mcp.genfeed.ai/mcp'
      : 'http://localhost:3014/mcp';
  },

  apps: {
    admin:
      process.env.NEXT_PUBLIC_APPS_ADMIN_ENDPOINT || 'https://admin.genfeed.ai',
    get app() {
      return (
        getDesktopEnvironmentOverrides().appEndpoint ||
        process.env.NEXT_PUBLIC_APPS_APP_ENDPOINT ||
        'https://app.genfeed.ai'
      );
    },
    marketplace:
      process.env.NEXT_PUBLIC_APPS_MARKETPLACE_ENDPOINT ||
      'https://shop.genfeed.ai',
    website:
      getDesktopEnvironmentOverrides().websiteEndpoint ||
      process.env.NEXT_PUBLIC_APPS_WEBSITE_ENDPOINT ||
      'https://genfeed.ai',
  },

  get assetsEndpoint(): string {
    if (this.isDevelopment) {
      return 'https://cdn.genfeed.ai/assets';
    }
    return `${this.cdnUrl}/assets`;
  },
  CREDITS_LABEL: 'GEN',
  CREDITS_TRAINING_COST: 500,

  bookingUrl: 'https://calendar.app.google/S2Crg8uCe1dVnWRN6',

  get mcpConnectHref(): string {
    return `${this.apps.app}${getSettingsLandingPath('organization/agent-connections')}`;
  },

  get cdnUrl(): string {
    // Strip trailing slashes so composed paths never become `//logos/...`.
    return (
      getDesktopEnvironmentOverrides().cdnUrl ||
      process.env.NEXT_PUBLIC_CDN_URL ||
      'https://cdn.genfeed.ai'
    ).replace(TRAILING_SLASHES_PATTERN, '');
  },

  /**
   * Get the current app name based on the hostname
   * Returns null if running in development or unknown app
   */
  get currentApp(): 'admin' | 'app' | 'marketplace' | 'website' | null {
    const desktopAppName = getDesktopEnvironmentOverrides().appName;

    if (desktopAppName === 'desktop') {
      return 'app';
    }

    if (typeof window === 'undefined') {
      return null;
    }

    const hostname = window.location.hostname;

    if (hostname.includes('app.genfeed.ai')) {
      return 'app';
    }
    if (hostname.includes('shop.genfeed.ai')) {
      return 'marketplace';
    }
    if (hostname === 'genfeed.ai' || hostname === 'www.genfeed.ai') {
      return 'website';
    }

    // For local development, detect from port
    if (isLocalDevelopmentHostname(hostname)) {
      const port = window.location.port;

      if (port === '3000') {
        return 'app';
      }
      if (port === '3003') {
        return 'marketplace';
      }
      if (port === '3002') {
        return 'website';
      }
    }

    return null;
  },

  /**
   * Get the current theme preference from the theme cookie
   * @returns the raw preference, defaulting to System when absent or invalid
   */
  get currentTheme(): ThemePreference {
    if (typeof document === 'undefined') {
      return DEFAULT_THEME;
    }

    const themeCookie = document.cookie
      .split('; ')
      .find((row) => row.startsWith('theme='));

    const theme = themeCookie?.split('=')[1];

    return isThemePreference(theme) ? theme : DEFAULT_THEME;
  },

  // Feature flags
  ENABLE_SUBSCRIPTIONS: true,

  /** Pre-launch mode: hides SaaS pricing tiers and sign-up entry points. Set NEXT_PUBLIC_LAUNCH_MODE=open to disable. */
  get isPreLaunch(): boolean {
    return process.env.NEXT_PUBLIC_LAUNCH_MODE !== 'open';
  },

  getApiUrl(): string {
    return this.apiEndpoint;
  },

  help: {
    get documentation(): string {
      return (
        process.env.NEXT_PUBLIC_HELP_DOCUMENTATION_URL ??
        'https://docs.genfeed.ai'
      );
    },
    get gettingStarted(): string {
      return (
        process.env.NEXT_PUBLIC_HELP_GETTING_STARTED_URL ??
        'https://genfeed.ai/@genfeedai/articles/getting-started-with-genfeed-cloud'
      );
    },
    get selfHostedGettingStarted(): string {
      return (
        process.env.NEXT_PUBLIC_HELP_SELF_HOSTED_START_URL ??
        'https://docs.genfeed.ai/self-host/installation'
      );
    },
    get workflows(): string {
      return (
        process.env.NEXT_PUBLIC_HELP_WORKFLOWS_URL ??
        'https://docs.genfeed.ai/guides/studio'
      );
    },
    get faq(): string {
      return (
        process.env.NEXT_PUBLIC_HELP_FAQ_URL ?? 'https://docs.genfeed.ai/faq'
      );
    },
    get changelog(): string {
      return (
        process.env.NEXT_PUBLIC_HELP_CHANGELOG_URL ??
        'https://genfeed.ai/changelog'
      );
    },
    get cloudSupport(): string {
      return (
        process.env.NEXT_PUBLIC_HELP_CLOUD_SUPPORT_URL ??
        'https://genfeed.ai/contact'
      );
    },
    get selfHostedSupport(): string | undefined {
      return process.env.NEXT_PUBLIC_HELP_SELF_HOSTED_SUPPORT_URL;
    },
    get community(): string {
      return (
        process.env.NEXT_PUBLIC_HELP_COMMUNITY_URL ??
        EnvironmentService.social.discord
      );
    },
  },

  github: {
    core:
      process.env.NEXT_PUBLIC_GITHUB_CORE ||
      'https://github.com/genfeedai/genfeed.ai',
    issues:
      process.env.NEXT_PUBLIC_GITHUB_ISSUES ||
      'https://github.com/genfeedai/genfeed.ai/issues',
    org: process.env.NEXT_PUBLIC_GITHUB_ORG || 'https://github.com/genfeedai',
    prs:
      process.env.NEXT_PUBLIC_GITHUB_PRS ||
      'https://github.com/genfeedai/genfeed.ai/pulls',
  },

  get ingredientsEndpoint(): string {
    return `${this.cdnUrl}/ingredients`;
  },

  get isDevelopment(): boolean {
    return process.env.NODE_ENV === 'development';
  },

  get isProduction(): boolean {
    return process.env.NODE_ENV === 'production';
  },

  get isTest(): boolean {
    return process.env.NODE_ENV === 'test';
  },

  JWT_LABEL: process.env.NEXT_PUBLIC_JWT_LABEL || 'genfeed-jwt',

  LOGO_ALT: 'Genfeed.ai',

  get logoURL(): string {
    return `${this.assetsEndpoint}/branding/logo.svg`;
  },

  get MODELS_DEFAULT(): { image: string; video: string } {
    if (
      shouldUseLowestCostModelDefaults({
        isCloud: isCloudDeployment(),
        nodeEnv: process.env.NODE_ENV,
      })
    ) {
      return {
        image: LOWEST_COST_IMAGE_MODEL_KEY,
        video: LOWEST_COST_VIDEO_MODEL_KEY,
      };
    }

    return {
      image: CLOUD_QUALITY_IMAGE_MODEL_KEY,
      video: CLOUD_QUALITY_VIDEO_MODEL_KEY,
    };
  },

  /**
   * Stripe price IDs for subscription tiers
   * See: https://github.com/genfeedai/genfeed.ai/issues?q=is%3Aissue+pricing
   */
  plans: {
    creator: process.env.NEXT_PUBLIC_STRIPE_PRICE_SUBSCRIPTION_CREATOR_MONTHLY, // Creator $19/mo
    enterprise:
      process.env.NEXT_PUBLIC_STRIPE_PRICE_SUBSCRIPTION_ENTERPRISE_MONTHLY, // Enterprise custom
    // PAYG one-time credits
    payg: process.env.NEXT_PUBLIC_STRIPE_PRICE_PAYG,
    pro: process.env.NEXT_PUBLIC_STRIPE_PRICE_SUBSCRIPTION_PRO_MONTHLY, // Pro $49/mo
    scale: process.env.NEXT_PUBLIC_STRIPE_PRICE_SUBSCRIPTION_SCALE_MONTHLY, // Scale $499/mo
    team: process.env.NEXT_PUBLIC_STRIPE_PRICE_SUBSCRIPTION_TEAM_MONTHLY, // Team $149/mo
  },

  setDesktopOverrides(overrides: DesktopEnvironmentOverrides): void {
    if (typeof globalThis === 'undefined') {
      return;
    }

    globalThis.__GENFEED_DESKTOP_ENV__ = {
      ...getDesktopEnvironmentOverrides(),
      ...overrides,
    };
  },

  social: {
    discord:
      process.env.NEXT_PUBLIC_SOCIAL_DISCORD || 'https://discord.gg/Qy867n83Z4',
    facebook:
      process.env.NEXT_PUBLIC_SOCIAL_FACEBOOK ||
      'https://facebook.com/genfeedai',
    instagram:
      process.env.NEXT_PUBLIC_SOCIAL_INSTAGRAM ||
      'https://instagram.com/genfeedai',
    linkedin:
      process.env.NEXT_PUBLIC_SOCIAL_LINKEDIN ||
      'https://linkedin.com/company/genfeedai',
    tiktok:
      process.env.NEXT_PUBLIC_SOCIAL_TIKTOK || 'https://tiktok.com/@genfeedai',
    twitter:
      process.env.NEXT_PUBLIC_SOCIAL_TWITTER || 'https://x.com/genfeedai',
    youtube:
      process.env.NEXT_PUBLIC_SOCIAL_YOUTUBE ||
      'https://youtube.com/@genfeedai',
  },

  /**
   * Stripe publishable key for client-side Elements / Setup Intents
   */
  get stripePublishableKey(): string {
    return process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || '';
  },
  TEXT_MODEL_DEFAULT_COST: Number(process.env.NEXT_PUBLIC_TEXT_MODEL_COST || 3),
  USE_PRESIGNED_URLS: true,

  get wsEndpoint(): string {
    return (
      getDesktopEnvironmentOverrides().wsEndpoint ||
      process.env.NEXT_PUBLIC_WS_ENDPOINT ||
      'https://notifications.genfeed.ai'
    );
  },
} as const;
