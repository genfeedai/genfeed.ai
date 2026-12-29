import {
  AdDetailSummaryCard,
  AdsSearchResultsCard,
  CampaignLaunchPrepCard,
} from '@genfeedai/agent/components/AdsAgentCards';
import {
  ContentPreviewCard,
  OAuthConnectCard,
} from '@genfeedai/agent/components/AgentChatMessageCards';
import { AgentCompletionSummaryCard } from '@genfeedai/agent/components/AgentCompletionSummaryCard';
import { AgentLocalRunCard } from '@genfeedai/agent/components/AgentLocalRunCard';
import { AgentTransferProvenanceCard } from '@genfeedai/agent/components/AgentTransferProvenanceCard';
import { AiTextActionCard } from '@genfeedai/agent/components/AiTextActionCard';
import { AnalyticsSnapshotCard } from '@genfeedai/agent/components/AnalyticsSnapshotCard';
import { BrandCreateCard } from '@genfeedai/agent/components/BrandCreateCard';
import { BrandIdentityConfirmationCard } from '@genfeedai/agent/components/BrandIdentityConfirmationCard';
import { BrandInterviewCompleteCard } from '@genfeedai/agent/components/BrandInterviewCompleteCard';
import { BrandInterviewOfferCard } from '@genfeedai/agent/components/BrandInterviewOfferCard';
import { BrandVoiceProfileCard } from '@genfeedai/agent/components/BrandVoiceProfileCard';
import { BriefCard } from '@genfeedai/agent/components/BriefCard';
import {
  CampaignControlCard,
  CampaignCreateCard,
} from '@genfeedai/agent/components/CampaignCard';
import { ClipperRunCard } from '@genfeedai/agent/components/ClipperRunCard';
import { ClipperWorkflowRunCard } from '@genfeedai/agent/components/ClipperWorkflowRunCard';
import { ContentCalendarCard } from '@genfeedai/agent/components/ContentCalendarCard';
import { CreditsBalanceCard } from '@genfeedai/agent/components/CreditsBalanceCard';
import { EngagementOpportunityCard } from '@genfeedai/agent/components/EngagementOpportunityCard';
import { GenerationActionCard } from '@genfeedai/agent/components/GenerationActionCard';
import { ImageTransformCard } from '@genfeedai/agent/components/ImageTransformCard';
import { IngredientAlternativesCard } from '@genfeedai/agent/components/IngredientAlternativesCard';
import { IngredientPickerCard } from '@genfeedai/agent/components/IngredientPickerCard';
import { LivestreamBotCard } from '@genfeedai/agent/components/LivestreamBotCard';
import { MutationApprovalCard } from '@genfeedai/agent/components/MutationApprovalCard';
import { NextStepsCard } from '@genfeedai/agent/components/NextStepsCard';
import { OnboardingChecklistCard } from '@genfeedai/agent/components/OnboardingChecklistCard';
import { PageControlChangeCard } from '@genfeedai/agent/components/PageControlChangeCard';
import { PostListCard } from '@genfeedai/agent/components/PostListCard';
import { PublishPostCard } from '@genfeedai/agent/components/PublishPostCard';
import { ReviewGateCard } from '@genfeedai/agent/components/ReviewGateCard';
import { SchedulePostCard } from '@genfeedai/agent/components/SchedulePostCard';
import { StudioHandoffCard } from '@genfeedai/agent/components/StudioHandoffCard';
import { StudioProjectCard } from '@genfeedai/agent/components/StudioProjectCard';
import { TrendingTopicsCard } from '@genfeedai/agent/components/TrendingTopicsCard';
import { TurboRunCard } from '@genfeedai/agent/components/TurboRunCard';
import { TurboRunResultCard } from '@genfeedai/agent/components/TurboRunResultCard';
import { VersionsCard } from '@genfeedai/agent/components/VersionsCard';
import { VoiceCloneCard } from '@genfeedai/agent/components/VoiceCloneCard';
import { WhatWorkedCard } from '@genfeedai/agent/components/WhatWorkedCard';
import { WorkflowCreatedCard } from '@genfeedai/agent/components/WorkflowCreatedCard';
import { WorkflowExecuteCard } from '@genfeedai/agent/components/WorkflowExecuteCard';
import { WorkflowTriggerCard } from '@genfeedai/agent/components/WorkflowTriggerCard';
import type {
  AgentUiAction,
  AgentUiActionHandler,
} from '@genfeedai/agent/models/agent-chat.model';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { CardGap, CardPadding, CardVariant } from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';

export function UiActionRenderer({
  action,
  apiService,
  isDisabled = false,
  isReadOnly = false,
  onCopy,
  onOAuthConnect,
  onBrandCreate,
  onOpenInStudio,
  onSelectIngredient,
  onRetry,
  onUiAction,
}: {
  action: AgentUiAction;
  apiService?: AgentApiService;
  /** A live thread action is already running; keep the card visible but inert. */
  isDisabled?: boolean;
  /**
   * Archived / read-only threads: cards stay visible for reference but every
   * control (including href CTAs like Review Draft) is inert.
   */
  isReadOnly?: boolean;
  onCopy?: (content: string) => void | Promise<void>;
  onOAuthConnect?: (platform: string) => void;
  onBrandCreate?: (payload: {
    name: string;
    description: string;
  }) => void | Promise<void>;
  /** #4670 Open in Studio: navigates to the ready-to-use Studio generate URL. */
  onOpenInStudio?: (studioUrl: string) => void;
  onSelectIngredient?: (ingredient: { id: string; title?: string }) => void;
  onRetry?: () => void | Promise<void>;
  onUiAction?: AgentUiActionHandler;
}): ReactElement | null {
  const translate = useTranslations('agent.chrome');
  const isInert = isReadOnly || isDisabled;
  // Drop mutating handlers when archived or temporarily busy —
  // pointer-events-none alone is not enough for keyboard / programmatic
  // activation of nested controls.
  const liveOnCopy = isInert ? undefined : onCopy;
  const liveOnOAuthConnect = isInert ? undefined : onOAuthConnect;
  const liveOnBrandCreate = isInert ? undefined : onBrandCreate;
  const liveOnOpenInStudio = isInert ? undefined : onOpenInStudio;
  const liveOnSelectIngredient = isInert ? undefined : onSelectIngredient;
  const liveOnRetry = isInert ? undefined : onRetry;
  const liveOnUiAction = isInert ? undefined : onUiAction;
  // Cards that take apiService for live mutations must not receive it while
  // the thread is archived — otherwise their internal CTAs stay fully live.
  const liveApiService = isReadOnly ? undefined : apiService;

  let card: ReactElement | null = null;
  // Persisted threads can hold card types this build no longer renders.
  const actionType: string = action.type;

  switch (action.type) {
    case 'agent_transfer_card':
      card = (
        <AgentTransferProvenanceCard
          action={action}
          apiService={liveApiService}
          onCopy={liveOnCopy}
          onUiAction={liveOnUiAction}
        />
      );
      break;
    case 'completion_summary_card':
      card = (
        <AgentCompletionSummaryCard
          action={action}
          onCopy={liveOnCopy}
          onRetry={liveOnRetry}
          onUiAction={liveOnUiAction}
        />
      );
      break;
    case 'oauth_connect_card':
      card = (
        <OAuthConnectCard action={action} onConnect={liveOnOAuthConnect} />
      );
      break;
    case 'content_preview_card':
      card = (
        <ContentPreviewCard
          action={action}
          apiService={apiService}
          onCopy={liveOnCopy}
          onUiAction={liveOnUiAction}
        />
      );
      break;
    case 'generation_action_card':
      card = liveApiService ? (
        <GenerationActionCard
          action={action}
          apiService={liveApiService}
          isInert={isDisabled}
          onOpenInStudio={liveOnOpenInStudio}
          onUiAction={liveOnUiAction}
        />
      ) : null;
      break;
    case 'analytics_snapshot_card':
      card = <AnalyticsSnapshotCard action={action} />;
      break;
    case 'ads_search_results_card':
      card = <AdsSearchResultsCard action={action} />;
      break;
    case 'ad_detail_summary_card':
      card = <AdDetailSummaryCard action={action} />;
      break;
    case 'campaign_launch_prep_card':
      card = <CampaignLaunchPrepCard action={action} />;
      break;
    case 'mutation_approval_card':
      card = (
        <MutationApprovalCard action={action} onUiAction={liveOnUiAction} />
      );
      break;
    case 'publish_post_card':
      card = <PublishPostCard action={action} onUiAction={liveOnUiAction} />;
      break;
    case 'image_transform_card':
      card = <ImageTransformCard action={action} />;
      break;
    case 'outreach_sequence_create_card':
      card = <CampaignCreateCard action={action} />;
      break;
    case 'outreach_sequence_control_card':
      card = (
        <CampaignControlCard action={action} onUiAction={liveOnUiAction} />
      );
      break;
    case 'review_gate_card':
      card = <ReviewGateCard action={action} apiService={liveApiService} />;
      break;
    case 'ingredient_picker_card':
      card = (
        <IngredientPickerCard
          action={action}
          onSelect={liveOnSelectIngredient}
        />
      );
      break;
    case 'workflow_trigger_card':
      card = liveApiService ? (
        <WorkflowTriggerCard action={action} apiService={liveApiService} />
      ) : null;
      break;
    case 'clipper_workflow_run_card':
      card = liveApiService ? (
        <ClipperWorkflowRunCard action={action} apiService={liveApiService} />
      ) : null;
      break;
    case 'clipper_run_card':
      card = action.clipperRunState ? (
        <ClipperRunCard state={action.clipperRunState} />
      ) : null;
      break;
    case 'ingredient_alternatives_card':
      card = liveApiService ? (
        <IngredientAlternativesCard
          action={action}
          apiService={liveApiService}
        />
      ) : null;
      break;
    case 'next_steps_card':
      card = <NextStepsCard action={action} onUiAction={liveOnUiAction} />;
      break;
    case 'local_run_card':
      card = <AgentLocalRunCard action={action} />;
      break;
    case 'schedule_post_card':
      card = <SchedulePostCard action={action} onUiAction={liveOnUiAction} />;
      break;
    case 'engagement_opportunity_card':
      card = <EngagementOpportunityCard action={action} />;
      break;
    case 'onboarding_checklist_card':
      card = <OnboardingChecklistCard action={action} />;
      break;
    case 'credits_balance_card':
      card = <CreditsBalanceCard action={action} />;
      break;
    case 'studio_handoff_card':
      card = <StudioHandoffCard action={action} />;
      break;
    case 'studio_project_card':
      card = <StudioProjectCard action={action} onUiAction={liveOnUiAction} />;
      break;
    case 'brand_create_card':
      card = <BrandCreateCard action={action} onCreate={liveOnBrandCreate} />;
      break;
    case 'brand_identity_confirmation_card':
      card = (
        <BrandIdentityConfirmationCard
          action={action}
          onUiAction={
            liveOnUiAction
              ? async (actionName, payload) => {
                  const outcome = await liveOnUiAction(actionName, payload);
                  // A void legacy outcome is a failure; `'pending'` passes
                  // through so the card stays in flight.
                  return outcome === true || outcome === 'pending'
                    ? outcome
                    : false;
                }
              : undefined
          }
        />
      );
      break;
    case 'workflow_execute_card':
      card = liveApiService ? (
        <WorkflowExecuteCard action={action} apiService={liveApiService} />
      ) : null;
      break;
    case 'post_list_card':
      card = <PostListCard action={action} />;
      break;
    case 'what_worked_card':
      card = <WhatWorkedCard action={action} onUiAction={liveOnUiAction} />;
      break;
    case 'brief_card':
      card = <BriefCard action={action} onUiAction={liveOnUiAction} />;
      break;
    case 'versions_card':
      card = (
        <VersionsCard
          action={action}
          apiService={apiService}
          onUiAction={liveOnUiAction}
        />
      );
      break;
    case 'trending_topics_card':
      card = <TrendingTopicsCard action={action} />;
      break;
    case 'content_calendar_card':
      card = <ContentCalendarCard action={action} />;
      break;
    case 'turbo_run_card':
      card = <TurboRunCard action={action} />;
      break;
    case 'turbo_run_result_card':
      card = <TurboRunResultCard action={action} onUiAction={liveOnUiAction} />;
      break;
    case 'voice_clone_card':
      card = liveApiService ? (
        <VoiceCloneCard action={action} apiService={liveApiService} />
      ) : null;
      break;
    case 'brand_voice_profile_card':
      card = (
        <BrandVoiceProfileCard action={action} onUiAction={liveOnUiAction} />
      );
      break;
    case 'workflow_created_card':
      card = (
        <WorkflowCreatedCard action={action} onUiAction={liveOnUiAction} />
      );
      break;
    case 'bot_created_card':
      card = <LivestreamBotCard action={action} onUiAction={liveOnUiAction} />;
      break;
    case 'livestream_bot_status_card':
      card = <LivestreamBotCard action={action} onUiAction={liveOnUiAction} />;
      break;
    case 'brand_interview_offer_card':
      card = (
        <BrandInterviewOfferCard action={action} onUiAction={liveOnUiAction} />
      );
      break;
    case 'brand_interview_complete_card':
      card = <BrandInterviewCompleteCard action={action} />;
      break;
    case 'ai_text_action_card':
      card = (
        <AiTextActionCard
          action={action}
          onApply={
            liveOnUiAction
              ? ({ text, selectedAction }) =>
                  liveOnUiAction('apply_to_draft', {
                    sourceAction: selectedAction,
                    text,
                  })
              : undefined
          }
        />
      );
      break;
    case 'page_control_change_card':
      card = <PageControlChangeCard action={action} isInert={isInert} />;
      break;
    default:
      card = (
        <Card
          gap={CardGap.NONE}
          padding={CardPadding.SM}
          role="status"
          variant={CardVariant.BORDERED}
        >
          <p className="text-sm text-foreground">
            {translate('unsupportedCard')}
            {` (${actionType})`}
          </p>
        </Card>
      );
      break;
  }

  if (!card) {
    return null;
  }

  // Keep this shell mounted in both live and inert states. Conditionally
  // inserting it remounts stateful cards when an action starts, which erases
  // their pending/success state before the action promise resolves.
  // `inert` blocks pointer + keyboard focus. Archived mutation cards omit
  // apiService and render null; temporarily busy cards retain it so their
  // state remains visible while their handlers stay disconnected.
  return (
    <div
      aria-disabled={isInert ? 'true' : undefined}
      className={isInert ? 'select-none opacity-60' : 'contents'}
      data-archived-readonly={isReadOnly ? 'true' : undefined}
      data-testid={
        isReadOnly
          ? 'ui-action-archived-readonly'
          : isDisabled
            ? 'ui-action-busy'
            : undefined
      }
      // React 19 supports the inert boolean attribute.
      inert={isInert}
    >
      {card}
    </div>
  );
}
