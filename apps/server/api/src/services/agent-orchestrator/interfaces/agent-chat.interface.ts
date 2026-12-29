import type { AgentApiKeyContext } from '@api/helpers/utils/auth/api-key-publishing-scope.util';
import type { AgentInitiatingPrincipal } from '@api/services/agent-orchestrator/utils/agent-initiating-principal.util';
import type {
  AgentAutonomyMode,
  AgentGenerationMode,
  AgentThreadMode,
  AgentType,
  RouterPriority,
} from '@genfeedai/contracts';
import type { ModelChoices } from '@genfeedai/contracts/constants';
import type {
  AgentArtifactReference,
  AgentPageControl,
  AgentReviewQueueSnapshot,
  AnalyticsQueryReference,
  CreativeAppAgentContext,
  KnowledgeSelection,
  ScopedResearchFindingReference,
  SocialInboxAgentContextRecord,
  SocialInboxReference,
  ValidatedAgentScope,
} from '@genfeedai/contracts/interfaces';
import type { ResolvedRuntimeSkill } from '@genfeedai/contracts/interfaces/ai';

import type { GenerationEntry } from '@genfeedai/contracts/interfaces/content/generation-entry.interface';

export type { AgentGenerationMode };

export interface AgentChatAttachment {
  ingredientId: string;
  url: string;
  kind?: string;
  name?: string;
}

/** A social post the person picked in their browser (untrusted; quoted as data). */
export interface AgentSourcePost {
  author?: string;
  platform?: string;
  text?: string;
  url?: string;
}

export interface AgentPageContext {
  authorizedSocialContext?: SocialInboxAgentContextRecord[];
  analyticsQuery?: AnalyticsQueryReference;
  contentFormat?: string;
  /** The creative app page the viewer is on (untrusted; grants no scope). */
  creativeApp?: CreativeAppAgentContext;
  draftBody?: string;
  draftInstructions?: string;
  draftSummary?: string;
  draftTitle?: string;
  draftType?: string;
  /** Controls on the viewer's page (untrusted; names and values are data). */
  pageControls?: AgentPageControl[];
  postAuthor?: string;
  postContent?: string;
  researchReferences?: ScopedResearchFindingReference[];
  route?: string;
  selectedText?: string;
  socialReferences?: SocialInboxReference[];
  sourcePost?: AgentSourcePost;
  /** Viewer's IANA timezone (untrusted); validated before it reaches the prompt. */
  timezone?: string;
  url?: string;
}

export interface AgentGenerationSettings {
  aspectRatio: string;
  duration?: number;
  model?: string;
  outputs?: number;
  prioritize?: RouterPriority;
  resolution?: string;
}

/**
 * What a proactive agent run generates for: the agent's configured platforms
 * and topics, merged over the brand's agent defaults at dispatch.
 */
export interface AgentRunBriefTargets {
  platforms: string[];
  topics: string[];
}

export interface AgentChatRequest {
  /** Captured by server acceptance; not a public request authority. */
  generationEntry?: GenerationEntry;
  /** Trusted internal proactive targets; rejected on any other request. */
  agentBrief?: AgentRunBriefTargets;
  creditBudget?: number;
  autonomyMode?: AgentAutonomyMode;
  agentType?: AgentType;
  artifactReferences?: AgentArtifactReference[];
  attachments?: AgentChatAttachment[];
  brandId?: string | null;
  clientRequestId?: string;
  content: string;
  expectedContextVersion?: number;
  generationMode?: AgentGenerationMode;
  generationSettings?: AgentGenerationSettings;
  /** Explicit Knowledge selection for content generated in this turn. */
  knowledgeSelection?: KnowledgeSelection;
  /** What the conversation makes each type with. Only meaningful when creating
   * a thread: an existing thread keeps its own persisted picks. */
  modelChoices?: ModelChoices;
  pageContext?: AgentPageContext;
  /** Skills the operator picked from the composer `/` palette for this turn. */
  requestedSkillSlugs?: string[];
  /** #4672 per-thread agent mode. Only meaningful when creating a thread —
   * an existing thread keeps its own persisted mode regardless. */
  agentMode?: AgentThreadMode;
  threadId?: string;
  /** Trusted internal provenance for a user-confirmed cross-thread handoff. */
  transferId?: string;
  /** Trusted internal: another agent starts this run. */
  isSubAgent?: boolean;
  model?: string;
  source?: 'agent' | 'proactive';
  systemPromptOverride?: string;
  /** False when the invoking host cannot persist or resume an approval. */
  hostSupportsApproval?: boolean;
}

export interface AgentTurnAcknowledgement {
  brandId?: string;
  clientRequestId: string;
  contextId: string;
  contextVersion: number;
  queuedAt: string;
  executionId: string;
  status: 'queued';
  threadId: string;
}

export interface AgentChatContext {
  /**
   * The user whose identity keys this turn's idempotency. Only set when a
   * continuation belongs to someone other than the actor: an owner recovering
   * a collaborator's answer reuses the answer's own continuation instead of
   * starting a second one (#10029).
   */
  idempotencyUserId?: string;
  /**
   * The question this turn's content answered. It is already saved, so the
   * content must not also answer another question still open in the thread.
   */
  answeredInputRequestId?: string;
  generationEntry?: GenerationEntry;
  agentBrief?: AgentRunBriefTargets;
  creditBudget?: number;
  /** Part of `creditBudget` this run gave its helpers before it was run again. */
  allocatedCredits?: number;
  autonomyMode?: AgentAutonomyMode;
  /** Another agent started this run on its task; no person did. */
  isSubAgent?: boolean;
  requestedSkillSlugs?: string[];
  apiKeyContext?: AgentApiKeyContext;
  /**
   * The authenticated principal this turn acts for. Set only where a request is
   * authenticated and restored from the durable turn record; absent for system
   * turns. A strategy turn binds its strategy's persisted actor instead, read
   * live when a schedule is saved; any other system turn leaves it unbound.
   */
  initiatingPrincipal?: AgentInitiatingPrincipal;
  /** Queue-owned turns await execution so BullMQ retains the durable lease. */
  executionMode?: 'background';
  /** Campaign ID — when set, enables campaign coordination features */
  campaignId?: string;
  /**
   * Router request vocabulary (lowercase). The persisted setting is the Prisma
   * enum `GenerationPriority` (SCREAMING) — map it with `toRouterPriority`
   * before it reaches this context or `body.prioritize`.
   */
  generationPriority?: RouterPriority;
  /** Per-turn media routing selected by the operator. */
  generationMode?: AgentGenerationMode;
  /** Validated media settings selected in the conversation composer. */
  generationSettings?: AgentGenerationSettings;
  /** Explicit Knowledge selection chosen in the conversation composer. */
  knowledgeSelection?: KnowledgeSelection;
  organizationId: string;
  /** Resolved runtime skills for tool set augmentation */
  resolvedSkills?: ResolvedRuntimeSkill[];
  scope?: ValidatedAgentScope;
  /** Workflow execution that owns the current turn. */
  executionId?: string;
  /** Strategy ID — enables content attribution on created posts/content */
  strategyId?: string;
  userId: string;
  /** False when the invoking host cannot persist or resume an approval. */
  hostSupportsApproval?: boolean;
}

export interface ToolCallSummary {
  creditsUsed: number;
  durationMs: number;
  error?: string;
  parameters?: Record<string, unknown>;
  resultSummary?: string;
  reviewQueue?: AgentReviewQueueSnapshot;
  status: 'completed' | 'failed';
  toolName: string;
}

export interface AgentChatResult {
  brandId?: string | null;
  contextVersion?: number;
  threadId: string;
  creditsRemaining: number;
  creditsUsed: number;
  message: {
    content: string;
    metadata: Record<string, unknown>;
    role: string;
  };
  toolCalls: ToolCallSummary[];
  /**
   * Set when the run ended failed without throwing (a structured result with
   * `success: false`): its thread log records `run.failed`, and its
   * announcement must settle it the same way.
   */
  runOutcome?: { error: string; status: 'failed' };
}

export interface AgentThreadUiActionRequest {
  action: string;
  brandId?: string | null;
  /** Names the press that started the run, so its reply can find its way back. */
  clientRequestId?: string;
  expectedContextVersion?: number;
  payload?: Record<string, unknown>;
  threadId: string;
}
