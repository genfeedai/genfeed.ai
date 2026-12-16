import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type {
  PWAAppConfig,
  PWAAppNameKey,
} from '@genfeedai/contracts/interfaces/pwa/pwa.interface';

const PWA_THEME_DEFAULTS = {
  backgroundColor: '#1a1a2e',
  scope: APP_ROUTES.ROOT,
  startUrl: APP_ROUTES.ROOT,
  themeColorDark: '#1a1a2e',
  themeColorLight: '#ffffff',
} as const;

function createPWAConfig(
  appName: PWAAppNameKey,
  shortName: string,
  description: string,
): PWAAppConfig {
  return {
    ...PWA_THEME_DEFAULTS,
    appName,
    description,
    displayName: `Genfeed ${shortName}`,
    shortName,
  };
}

export const PWA_APPS: Record<PWAAppNameKey, PWAAppConfig> = {
  analytics: createPWAConfig(
    'analytics',
    'Analytics',
    'Track performance and insights for your content',
  ),
  app: createPWAConfig(
    'app',
    'Content Hub',
    'AI-powered content management hub for your content lifecycle',
  ),
  automation: createPWAConfig(
    'automation',
    'Automation',
    'Automate content workflows with AI agents',
  ),
  dashboard: createPWAConfig(
    'dashboard',
    'Overview',
    'Overview of your Genfeed AI workspace',
  ),
  manager: createPWAConfig(
    'manager',
    'Manager',
    'Manage your AI-generated content library and assets',
  ),
  marketplace: createPWAConfig(
    'marketplace',
    'Marketplace',
    'Creator marketplace for workflows, prompts, and digital products',
  ),
  publishing: createPWAConfig(
    'publishing',
    'Publishing',
    'Schedule and publish content across social platforms',
  ),
  settings: createPWAConfig(
    'settings',
    'Settings',
    'Configure your Genfeed account and preferences',
  ),
  studio: createPWAConfig(
    'studio',
    'Studio',
    'AI-powered content creation studio for videos and images',
  ),
  workflows: createPWAConfig(
    'workflows',
    'Workflows',
    'Visual workflow builder for AI content automation',
  ),
};
