import analytics from '../../messages/en/pages/analytics.json';
import brandOsSettings from '../../messages/en/pages/brandOsSettings.json';
import brandSocialMedia from '../../messages/en/pages/brandSocialMedia.json';
import brandVideoKit from '../../messages/en/pages/brandVideoKit.json';
import generationReceipts from '../../messages/en/pages/generationReceipts.json';
import library from '../../messages/en/pages/library.json';
import onboarding from '../../messages/en/pages/onboarding.json';
import organizationRouting from '../../messages/en/pages/organizationRouting.json';
import platformFlags from '../../messages/en/pages/platformFlags.json';

const messages = {
  // The app rail's hover previews, which onboarding shows locked.
  analytics: {
    metricDefinitionLabel: analytics.metricDefinitionLabel,
    metricDefinitions: analytics.metricDefinitions,
    metricLabels: analytics.metricLabels,
  },
  brandOsSettings,
  // The Connect account dialog the brand link step opens.
  brandSocialMedia: {
    connect: brandSocialMedia.connect,
    connectAccount: brandSocialMedia.connectAccount,
    connectAccountModalDescription:
      brandSocialMedia.connectAccountModalDescription,
    connectedCount: brandSocialMedia.connectedCount,
    connectingEllipsis: brandSocialMedia.connectingEllipsis,
    noPlatformsFound: brandSocialMedia.noPlatformsFound,
    searchPlatforms: brandSocialMedia.searchPlatforms,
  },
  brandVideoKit: { diff: brandVideoKit.diff, options: brandVideoKit.options },
  generationReceipts: { identitySnapshot: generationReceipts.identitySnapshot },
  library: { knowledge: library.knowledge },
  onboarding,
  // A payment link names its organization; the plans page confirms it first.
  organizationRouting,
  platformFlags,
};

export default messages;
