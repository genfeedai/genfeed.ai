import automation from '../../messages/en/pages/automation.json';
import costUsage from '../../messages/en/pages/costUsage.json';
import creatorEarnings from '../../messages/en/pages/creatorEarnings.json';
import identityDefaults from '../../messages/en/pages/identityDefaults.json';
import models from '../../messages/en/pages/models.json';
import organizationSettings from '../../messages/en/pages/organizationSettings.json';
import productEmailPreferences from '../../messages/en/pages/productEmailPreferences.json';
import settings from '../../messages/en/pages/settings.json';

const messages = {
  // The status of a run on the usage pages.
  automation: { workflowExecutions: automation.workflowExecutions },
  settings: {
    brandMove: settings.brandMove,
    memory: settings.memory,
    members: settings.members,
    organizationAutomation: settings.organizationAutomation,
    organizationCustomModels: settings.organizationCustomModels,
    organizationGeneration: settings.organizationGeneration,
    organizationNotifications: settings.organizationNotifications,
    organizationIdentity: settings.organizationIdentity,
    organizationLanguage: settings.organizationLanguage,
    organizationMcpApproval: settings.organizationMcpApproval,
    organizationSwitches: settings.organizationSwitches,
    policy: settings.policy,
    publishingCaps: settings.publishingCaps,
  },
  models,
  costUsage,
  creatorEarnings,
  identityDefaults,
  productEmailPreferences,
  organizationSettings,
};

export default messages;
