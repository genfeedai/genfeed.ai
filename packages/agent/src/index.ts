// Components
export {
  AgentAcpPermissionCard,
  AgentAcpPermissionStack,
} from '@genfeedai/agent/components/AgentAcpPermissionCard';
export {
  AgentApiServiceProvider,
  useAgentApiService,
} from '@genfeedai/agent/components/AgentApiServiceContext';
export { AgentChatContainer } from '@genfeedai/agent/components/AgentChatContainer';
export type { ExtractedMention } from '@genfeedai/agent/components/AgentChatInput';
export { AgentChatInput } from '@genfeedai/agent/components/AgentChatInput';
export { AgentChatMessage } from '@genfeedai/agent/components/AgentChatMessage';
export { AgentFullPage } from '@genfeedai/agent/components/AgentFullPage';
export {
  type AgentHandoffActions,
  AgentHandoffProvider,
} from '@genfeedai/agent/components/AgentHandoffContext';
export { AgentIconStrip } from '@genfeedai/agent/components/AgentIconStrip';
export { AgentInlineVariationStrip } from '@genfeedai/agent/components/AgentInlineVariationStrip';
export { AgentInputRequestOverlay } from '@genfeedai/agent/components/AgentInputRequestOverlay';
export { AgentMessageAuthorProvider } from '@genfeedai/agent/components/AgentMessageAuthorContext';
export { AgentOutputsPanel } from '@genfeedai/agent/components/AgentOutputsPanel';
export { AgentPanel } from '@genfeedai/agent/components/AgentPanel';
export { AgentRunsList } from '@genfeedai/agent/components/AgentRunsList';
export { AgentSidebar } from '@genfeedai/agent/components/AgentSidebar';
export { AgentSidebarContent } from '@genfeedai/agent/components/AgentSidebarContent';
export { AgentStrategyConfig } from '@genfeedai/agent/components/AgentStrategyConfig';
export { AgentStrategyStatus } from '@genfeedai/agent/components/AgentStrategyStatus';
export {
  AgentThreadList,
  type AgentThreadListProps,
} from '@genfeedai/agent/components/AgentThreadList';
export {
  AgentThreadOpenProvider,
  useAgentThreadOpen,
} from '@genfeedai/agent/components/AgentThreadOpenContext';
export {
  type AgentThreadResolution,
  AgentThreadResolutionProvider,
  useAgentThreadResolution,
} from '@genfeedai/agent/components/AgentThreadResolutionContext';
export { AgentToolCallDisplay } from '@genfeedai/agent/components/AgentToolCallDisplay';
// Block renderers
export {
  CompositeLayout,
  DashboardOpenUIRenderer,
  DynamicBlockGrid,
  DynamicChart,
  DynamicTable,
} from '@genfeedai/agent/components/blocks';
export { ClipperRunCard } from '@genfeedai/agent/components/ClipperRunCard';
export {
  type ConversationComposerShellContextValue,
  ConversationComposerShellProvider,
  useConversationComposerShell,
} from '@genfeedai/agent/components/ConversationComposerShellContext';
export { ConversationDockPanel } from '@genfeedai/agent/components/ConversationDockPanel';
export { GenerationActionCard } from '@genfeedai/agent/components/GenerationActionCard';
export { IngredientAlternativesCard } from '@genfeedai/agent/components/IngredientAlternativesCard';
export { IngredientPickerCard } from '@genfeedai/agent/components/IngredientPickerCard';
export { TimelineStreamingRow } from '@genfeedai/agent/components/TimelineStreamingRow';
export { TimelineWorkEntry } from '@genfeedai/agent/components/TimelineWorkEntry';
export { TimelineWorkGroup } from '@genfeedai/agent/components/TimelineWorkGroup';
export { ToolCallDetailPanel } from '@genfeedai/agent/components/ToolCallDetailPanel';
export { WorkflowTriggerCard } from '@genfeedai/agent/components/WorkflowTriggerCard';
// Constants
export { AGENT_PANEL_ICON_STRIP_WIDTH } from '@genfeedai/agent/constants/agent-panel.constant';
export { AGENT_SLASH_COMMANDS } from '@genfeedai/agent/constants/agent-slash-commands.constant';
export {
  CONVERSATION_COMPOSER_ACTIONS,
  getConversationComposerAction,
  parseConversationComposerCommand,
  resolveConversationComposerDestinationHref,
} from '@genfeedai/agent/constants/conversation-composer-actions.constant';
export {
  AGENT_CONVERSATION_INLINE_ROW_CLASS,
  AGENT_CONVERSATION_SURFACE_CLASS,
  AGENT_CONVERSATION_SURFACE_RADIUS_CLASS,
  AGENT_CONVERSATION_TRACK_CLASS,
} from '@genfeedai/agent/constants/conversation-layout.constant';
export type {
  DashboardBlocksParseResult,
  DashboardOpenUIComponent,
  DashboardValidationIssue,
  DashboardValidationIssueCode,
} from '@genfeedai/agent/dashboard';
export {
  createUnsupportedDashboardTreeBlock,
  DASHBOARD_KPI_CATALOG,
  DASHBOARD_OPENUI_COMPONENTS,
  getDashboardPreset,
  parseAgentDashboardBlocks,
  parseDashboardOpenUIDocument,
} from '@genfeedai/agent/dashboard';
// Hooks
export { useAgentChat } from '@genfeedai/agent/hooks/use-agent-chat';
export { useAgentChatStream } from '@genfeedai/agent/hooks/use-agent-chat-stream';
export { useAgentDashboardPersistence } from '@genfeedai/agent/hooks/use-agent-dashboard-persistence';
export {
  AGENT_DRAFT_SUGGESTION_EVENT,
  type AgentDraftSuggestionPayload,
  useAgentDraftContext,
} from '@genfeedai/agent/hooks/use-agent-draft-context';
export { useAgentPageContext } from '@genfeedai/agent/hooks/use-agent-page-context';
export { useCharacterMentions } from '@genfeedai/agent/hooks/use-character-mentions';
export { useDesktopRuntimeCapabilities } from '@genfeedai/agent/hooks/use-desktop-runtime-capabilities';
export { useStudioCharacterMentions } from '@genfeedai/agent/hooks/use-studio-character-mentions';
export type {
  AgentChatMessage as AgentChatMessageModel,
  AgentChatMessageMetadata,
  AgentChatPayload,
  AgentChatResponse,
  AgentChatStreamResponse,
  AgentInputOption,
  AgentInputQuestion,
  AgentInputRequest,
  AgentInputRequestPayload,
  AgentInputResolvedPayload,
  AgentPageContext,
  AgentStreamDonePayload,
  AgentStreamErrorPayload,
  AgentStreamReasoningPayload,
  AgentStreamStartPayload,
  AgentStreamTokenPayload,
  AgentStreamToolCompletePayload,
  AgentStreamToolStartPayload,
  AgentStreamUIBlocksPayload,
  AgentThread,
  AgentThreadShare,
  AgentThreadSnapshot,
  AgentThreadSnapshotTimelineEntry,
  AgentThreadUiActionRun,
  AgentThreadUiActionState,
  AgentToolCall,
  AgentToolCallSummary,
  AgentUiAction,
  AgentUiActionAckResponse,
  AgentUiActionHandler,
  AgentUiActionOutcome,
  AgentWorkEvent,
  AgentWorkEventPayload,
  CreateThreadPayload,
  SendMessagePayload,
  UpdateAgentThreadContextPayload,
} from '@genfeedai/agent/models/agent-chat.model';
export {
  AgentWorkEventStatus,
  AgentWorkEventType,
} from '@genfeedai/agent/models/agent-chat.model';
export type {
  AgentMessageAuthor,
  AgentMessageAuthors,
} from '@genfeedai/agent/models/agent-message-authors.model';
export type {
  AgentStrategy,
  AgentStrategyRun,
  ContentMixConfig,
  CreateAgentStrategyPayload,
  UpdateAgentStrategyPayload,
} from '@genfeedai/agent/models/agent-strategy.model';
export type { SuggestedAction } from '@genfeedai/agent/models/agent-suggested-action.model';
export type {
  ConversationComposerActionDefinition,
  ConversationComposerActionInvocation,
  ConversationComposerActionName,
  ConversationComposerArtifactReference,
  ConversationComposerContextReference,
  ConversationComposerContextReferenceKind,
  ConversationComposerDispatchResult,
  ConversationComposerDispatchStatus,
  ConversationComposerGenerationMode,
  ConversationComposerScope,
  ConversationComposerSendOptions,
  ParsedConversationComposerCommand,
  PersistedConversationComposerAttachment,
  PersistedConversationComposerDraft,
} from '@genfeedai/agent/models/conversation-composer.model';
export type {
  AgentApiConfig,
  AgentApiError,
  CredentialMentionItem,
  GenerateIngredientResult,
  GenerationModel,
} from '@genfeedai/agent/services';
export {
  AgentApiAuthError,
  AgentApiDecodeError,
  AgentApiRequestError,
} from '@genfeedai/agent/services';
// Services
export { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
export { AgentStrategyApiService } from '@genfeedai/agent/services/agent-strategy-api.service';
export type {
  AgentChatStore,
  PendingAcpPermission,
} from '@genfeedai/agent/stores/agent-chat.store';
// Stores
export {
  AGENT_PANEL_OPEN_KEY,
  useAgentChatStore,
} from '@genfeedai/agent/stores/agent-chat.store';
export type { AgentDashboardStore } from '@genfeedai/agent/stores/agent-dashboard.store';
export { useAgentDashboardStore } from '@genfeedai/agent/stores/agent-dashboard.store';
export type { AgentStrategyStore } from '@genfeedai/agent/stores/agent-strategy.store';
export { useAgentStrategyStore } from '@genfeedai/agent/stores/agent-strategy.store';
export type { StableTimelineEntriesState } from '@genfeedai/agent/utils/compute-stable-timeline-entries';
export {
  computeStableTimelineEntries,
  EMPTY_STABLE_TIMELINE_ENTRIES_STATE,
} from '@genfeedai/agent/utils/compute-stable-timeline-entries';
export type {
  EnrichedWorkEvent,
  HistoricalTimeline,
  TimelineAssistantMessage,
  TimelineEntry,
  TimelineStreaming,
  TimelineUserMessage,
  TimelineWorkGroup as TimelineWorkGroupEntry,
} from '@genfeedai/agent/utils/derive-timeline';
// Utils
export {
  composeTimelineWithStream,
  deriveHistoricalTimeline,
  deriveTimeline,
} from '@genfeedai/agent/utils/derive-timeline';
export {
  extractLastGeneratedAssetFromMessages,
  extractLastGeneratedAssetFromMetadata,
  resolveLastGeneratedAsset,
} from '@genfeedai/agent/utils/extract-last-generated-asset.util';
export {
  type AgentErrorDescriptor,
  type FormattedAgentError,
  formatAgentError,
  formatAgentFailureMessage,
} from '@genfeedai/agent/utils/format-agent-error.util';
export { formatDuration } from '@genfeedai/agent/utils/format-duration';
export { isRenderableThreadId } from '@genfeedai/agent/utils/thread-id.util';
// Models
export type {
  ClipperRunCardState,
  ClipperRunModes,
  ClipperRunStep,
} from '@genfeedai/contracts/interfaces';
export type {
  AttachmentItem,
  ChatAttachment,
  UseAttachmentsOptions,
  UseAttachmentsReturn,
} from '@genfeedai/props/ui/attachments.props';
