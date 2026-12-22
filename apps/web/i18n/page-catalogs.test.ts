import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import pages from '../messages/en/pages';

const ORIGINAL_NAMES = [
  'about',
  'accountHistoryImport',
  'activities',
  'adminAgents',
  'adminBots',
  'adminContent',
  'adminCreditHolds',
  'adminCustomers',
  'adminEconomics',
  'adminElements',
  'adminFlags',
  'adminFolders',
  'adminGenerations',
  'adminLearning',
  'adminModelDetail',
  'adminModelPricing',
  'adminOrganizationReleases',
  'adminOrganizations',
  'adminOverview',
  'adminPlatform',
  'adminTemplates',
  'adminTitles',
  'adminTrainings',
  'adminUsers',
  'adminVoices',
  'adminWorkflows',
  'adsManager',
  'adsResearch',
  'agentCampaigns',
  'agentFailures',
  'analytics',
  'appCatalog',
  'articles',
  'automation',
  'autopilot',
  'brandAgentContext',
  'brandAgentProfile',
  'brandAgentSettings',
  'brandDetailOverview',
  'brandHarnessSettings',
  'brandKitReview',
  'brandKitSettings',
  'brandLinks',
  'brandOsSettings',
  'brandPublishingSettings',
  'brandSocialMedia',
  'brandVideoKit',
  'connectSocial',
  'connectors',
  'contentRuns',
  'costUsage',
  'creatorArticleUnlock',
  'creatorEarnings',
  'creatorSubscription',
  'creatorTip',
  'credentialPostingTimes',
  'desktopSettings',
  'discoveryTrends',
  'generationReceipts',
  'help',
  'identityDefaults',
  'ingredientTabs',
  'library',
  'livestreamBots',
  'models',
  'notificationChannels',
  'oauth',
  'onboarding',
  'organizationLanding',
  'organizationRouting',
  'organizationSettings',
  'outreachCampaign',
  'platformFlags',
  'platformSettings',
  'platforms',
  'posts',
  'productEmailPreferences',
  'publishing',
  'remixBrief',
  'replyDrip',
  'settings',
  'socialIntelligence',
  'socialWarmup',
  'studioClipper',
  'studioEditor',
  'studioEditorLock',
  'studioEditorPanels',
  'studioMotion',
  'studioPlayground',
  'studioStoryboard',
  'systemEmailPerformance',
  'tasks',
  'turboProjects',
  'unitEconomics',
  'warmupAccounts',
  'workflows',
  'workspaceOverview',
];

describe('page catalog partitions', () => {
  it('preserves every original namespace and every partition in the aggregate', () => {
    const directory = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '../messages/en/pages',
    );
    const files = readdirSync(directory)
      .filter((file) => file.endsWith('.json'))
      .sort();
    expect(Object.keys(pages).sort()).toEqual(ORIGINAL_NAMES);
    expect(files.map((file) => file.slice(0, -5))).toEqual(ORIGINAL_NAMES);
    for (const file of files) {
      expect(pages[file.slice(0, -5) as keyof typeof pages]).toEqual(
        JSON.parse(readFileSync(path.join(directory, file), 'utf8')),
      );
    }
  });
});
