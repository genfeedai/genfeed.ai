import automation from '../../messages/en/pages/automation.json';
import brandAgentContext from '../../messages/en/pages/brandAgentContext.json';
import brandAgentProfile from '../../messages/en/pages/brandAgentProfile.json';
import brandAgentSettings from '../../messages/en/pages/brandAgentSettings.json';
import brandDetailOverview from '../../messages/en/pages/brandDetailOverview.json';
import brandHarnessSettings from '../../messages/en/pages/brandHarnessSettings.json';
import brandKitReview from '../../messages/en/pages/brandKitReview.json';
import brandKitSettings from '../../messages/en/pages/brandKitSettings.json';
import brandLinks from '../../messages/en/pages/brandLinks.json';
import brandOsSettings from '../../messages/en/pages/brandOsSettings.json';
import brandPublishingSettings from '../../messages/en/pages/brandPublishingSettings.json';
import brandVideoKit from '../../messages/en/pages/brandVideoKit.json';
import costUsage from '../../messages/en/pages/costUsage.json';
import generationReceipts from '../../messages/en/pages/generationReceipts.json';
import identityDefaults from '../../messages/en/pages/identityDefaults.json';
import library from '../../messages/en/pages/library.json';
import models from '../../messages/en/pages/models.json';
import settings from '../../messages/en/pages/settings.json';
import workflows from '../../messages/en/pages/workflows.json';

const messages = {
  // The status of a run on the usage pages.
  automation: { workflowExecutions: automation.workflowExecutions },
  settings: {
    skills: settings.skills,
  },
  costUsage,
  generationReceipts,
  identityDefaults,
  library: { knowledge: library.knowledge },
  models: { retired: models.retired },
  workflows: { modelPicker: workflows.modelPicker },
  brandHarnessSettings,
  brandKitReview,
  brandKitSettings,
  brandLinks,
  brandVideoKit,
  brandOsSettings,
  brandPublishingSettings,
  brandAgentContext,
  brandAgentProfile,
  brandAgentSettings,
  brandDetailOverview,
};

export default messages;
