import activities from '../../messages/en/pages/activities.json';
import adminAgents from '../../messages/en/pages/adminAgents.json';
import adminBots from '../../messages/en/pages/adminBots.json';
import adminContent from '../../messages/en/pages/adminContent.json';
import adminCreditHolds from '../../messages/en/pages/adminCreditHolds.json';
import adminCustomers from '../../messages/en/pages/adminCustomers.json';
import adminEconomics from '../../messages/en/pages/adminEconomics.json';
import adminElements from '../../messages/en/pages/adminElements.json';
import adminFlags from '../../messages/en/pages/adminFlags.json';
import adminFolders from '../../messages/en/pages/adminFolders.json';
import adminGenerations from '../../messages/en/pages/adminGenerations.json';
import adminLearning from '../../messages/en/pages/adminLearning.json';
import adminModelDetail from '../../messages/en/pages/adminModelDetail.json';
import adminModelPricing from '../../messages/en/pages/adminModelPricing.json';
import adminOrganizationReleases from '../../messages/en/pages/adminOrganizationReleases.json';
import adminOrganizations from '../../messages/en/pages/adminOrganizations.json';
import adminOverview from '../../messages/en/pages/adminOverview.json';
import adminPlatform from '../../messages/en/pages/adminPlatform.json';
import adminTemplates from '../../messages/en/pages/adminTemplates.json';
import adminTitles from '../../messages/en/pages/adminTitles.json';
import adminTrainings from '../../messages/en/pages/adminTrainings.json';
import adminUsers from '../../messages/en/pages/adminUsers.json';
import adminVoices from '../../messages/en/pages/adminVoices.json';
import adminWorkflows from '../../messages/en/pages/adminWorkflows.json';
import agentFailures from '../../messages/en/pages/agentFailures.json';
import analytics from '../../messages/en/pages/analytics.json';
import ingredientTabs from '../../messages/en/pages/ingredientTabs.json';
import library from '../../messages/en/pages/library.json';
import models from '../../messages/en/pages/models.json';
import platformSettings from '../../messages/en/pages/platformSettings.json';
import posts from '../../messages/en/pages/posts.json';
import studioPlayground from '../../messages/en/pages/studioPlayground.json';
import systemEmailPerformance from '../../messages/en/pages/systemEmailPerformance.json';
import unitEconomics from '../../messages/en/pages/unitEconomics.json';
import warmupAccounts from '../../messages/en/pages/warmupAccounts.json';

const messages = {
  adminContent,
  adminCustomers,
  adminElements,
  adminFolders,
  adminOverview,
  adminPlatform,
  activities,
  analytics: {
    accounts: analytics.accounts,
    brandOverview: analytics.brandOverview,
    brandsList: analytics.brandsList,
    metricLabels: analytics.metricLabels,
    organizationOverview: analytics.organizationOverview,
    reporting: analytics.reporting,
    platformDetail: analytics.platformDetail,
    postsList: analytics.postsList,
    topPosts: analytics.topPosts,
    overview: analytics.overview,
    performanceDataset: analytics.performanceDataset,
  },
  library,
  models,
  posts: {
    detail: posts.detail,
    engagementPreview: posts.engagementPreview,
    list: posts.list,
    threadPreview: posts.threadPreview,
  },
  studioPlayground: { crun: studioPlayground.crun },
  warmupAccounts,
  agentFailures,
  adminOrganizationReleases,
  adminOrganizations,
  adminFlags,
  adminLearning,
  platformSettings,
  adminAgents,
  adminBots,
  adminUsers,
  unitEconomics,
  adminTemplates,
  adminTitles: {
    analyticsOverview: adminTitles.analyticsOverview,
    asset: adminTitles.asset,
    brandAnalytics: adminTitles.brandAnalytics,
    brandsAnalytics: adminTitles.brandsAnalytics,
    businessAnalytics: adminTitles.businessAnalytics,
    platformAnalytics: adminTitles.platformAnalytics,
    user: adminTitles.user,
  },
  adminTrainings,
  adminCreditHolds,
  adminEconomics,
  adminGenerations,
  adminWorkflows,
  adminVoices,
  adminModelDetail,
  adminModelPricing,
  systemEmailPerformance,
  ingredientTabs,
};

export default messages;
