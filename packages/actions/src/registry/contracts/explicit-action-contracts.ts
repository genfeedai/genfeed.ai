import type { ActionContractSchemas } from './action-contract.interface';
import { getAdsActionContract } from './ads-action-contracts';
import { getAgentCampaignActionContract } from './agent-campaign-action-contracts';
import { getAgentEventRunActionContract } from './agent-event-run-action-contracts';
import { getAgentTurnActionContract } from './agent-turn-action-contracts';
import { getAiInfluencerActionContract } from './ai-influencer-action-contracts';
import { getAnalyticsActionContract } from './analytics-action-contracts';
import { getAnnotationActionContract } from './annotation-action-contracts';
import { getAuthorReplyActionContract } from './author-reply-action-contracts';
import { getAutomationActionContract } from './automation-action-contracts';
import { getBrandRemixActionContract } from './brand-remix-action-contracts';
import { getBreakoutResponseActionContract } from './breakout-response-action-contracts';
import { getCampaignOutreachActionContract } from './campaign-outreach-action-contracts';
import { getClipActionContract } from './clipper-action-contracts';
import { getContentLearningActionContract } from './content-learning-action-contracts';
import { getContentOptimizationActionContract } from './content-optimization-action-contracts';
import { getContentPipelineActionContract } from './content-pipeline-action-contracts';
import { getCriticalActionContract } from './critical-action-contracts';
import { getDailyPublishingActionContract } from './daily-publishing-action-contracts';
import { getEditorialActionContract } from './editorial-action-contracts';
import { getEmailDigestActionContract } from './email-digest-action-contracts';
import { getEmailProductSignalsActionContract } from './email-product-signals-action-contracts';
import { getInsightActionContract } from './insight-action-contracts';
import { getKnowledgeSourceActionContract } from './knowledge-source-action-contracts';
import { getKnowledgeToolActionContract } from './knowledge-tool-action-contracts';
import { getLifecycleEmailActionContract } from './lifecycle-email-action-contracts';
import { getListeningTopicActionContract } from './listening-topic-action-contracts';
import { getMaintenanceActionContract } from './maintenance-action-contracts';
import { getMotionControlActionContract } from './motion-control-action-contracts';
import { getNewsletterActionContract } from './newsletter-action-contracts';
import { getPatternExtractionActionContract } from './pattern-extraction-action-contracts';
import { getRemotionActionContract } from './remotion-action-contracts';
import { getReplyBotActionContract } from './reply-bot-action-contracts';
import { getScheduledPostActionContract } from './scheduled-post-action-contracts';
import { materializeJsonDocumentSchema } from './schema-builders';
import { getSignupPrefillActionContract } from './signup-prefill-action-contracts';
import { getSocialInboxActionContract } from './social-inbox-action-contracts';
import { getSocialReplyCampaignActionContract } from './social-reply-campaign-action-contracts';
import { getSocialSourceActionContract } from './social-source-action-contracts';
import { getSystemActionContract } from './system-action-contracts';
import { getTelegramActionContract } from './telegram-action-contracts';
import { getTurboRunActionContract } from './turbo-run-action-contracts';
import { getTwitterPipelineActionContract } from './twitter-pipeline-action-contracts';
import { getVideoEffectActionContract } from './video-effect-action-contracts';
import { getVisualCodeActionContract } from './visual-code-action-contracts';
import { getWorkflowNodeActionContract } from './workflow-node-action-contracts';
import { getWorkspaceTaskActionContract } from './workspace-task-action-contracts';
import { getYoutubeClipActionContract } from './youtube-clipper-action-contracts';

const CONTRACT_RESOLVERS = [
  getEmailProductSignalsActionContract,
  getRemotionActionContract,
  getVisualCodeActionContract,
  getDailyPublishingActionContract,
  getCriticalActionContract,
  getAdsActionContract,
  getContentOptimizationActionContract,
  getContentPipelineActionContract,
  getCampaignOutreachActionContract,
  getClipActionContract,
  getAgentCampaignActionContract,
  getAgentEventRunActionContract,
  getAgentTurnActionContract,
  getAnalyticsActionContract,
  getContentLearningActionContract,
  getEditorialActionContract,
  getEmailDigestActionContract,
  getAutomationActionContract,
  getAuthorReplyActionContract,
  getTurboRunActionContract,
  getWorkflowNodeActionContract,
  getAiInfluencerActionContract,
  getReplyBotActionContract,
  getSignupPrefillActionContract,
  getTelegramActionContract,
  getTwitterPipelineActionContract,
  getSocialInboxActionContract,
  getSocialReplyCampaignActionContract,
  getListeningTopicActionContract,
  getSocialSourceActionContract,
  getSystemActionContract,
  getMaintenanceActionContract,
  getAnnotationActionContract,
  getMotionControlActionContract,
  getVideoEffectActionContract,
  getNewsletterActionContract,
  getPatternExtractionActionContract,
  getScheduledPostActionContract,
  getLifecycleEmailActionContract,
  getInsightActionContract,
  getKnowledgeSourceActionContract,
  getKnowledgeToolActionContract,
  getBrandRemixActionContract,
  getBreakoutResponseActionContract,
  getWorkspaceTaskActionContract,
  getYoutubeClipActionContract,
] as const;

export function countExplicitActionContracts(id: string): number {
  return CONTRACT_RESOLVERS.filter((resolve) => resolve(id) !== undefined)
    .length;
}

export function getExplicitActionContract(id: string): ActionContractSchemas {
  const matches = CONTRACT_RESOLVERS.flatMap((resolve) => {
    const contract = resolve(id);
    return contract ? [contract] : [];
  });
  if (matches.length !== 1) {
    throw new Error(
      `Action ${id} must have exactly one explicit JSON Schema contract; found ${matches.length}`,
    );
  }
  const contract = matches[0];
  if (!contract) {
    throw new Error(`Action ${id} is missing an explicit JSON Schema contract`);
  }
  return {
    inputSchema: materializeJsonDocumentSchema(contract.inputSchema),
    outputSchema: materializeJsonDocumentSchema(contract.outputSchema),
  };
}
