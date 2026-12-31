import type { BrandAccessActor } from '@api/authorization/brand-access/brand-access.service';
import type { AgentRuntimeState } from '@genfeedai/contracts';
import type {
  AgentDashboardOperation,
  AgentInputRequestQuestion,
} from '@genfeedai/contracts/interfaces';

const AGENT_THREAD_EVENT_TYPES = [
  // A ui-action run acked but not started: it names the run and its source,
  // never the thread's active run (runs queue behind the thread lane).
  'thread.turn_queued',
  'thread.turn_requested',
  'thread.turn_started',
  'assistant.delta',
  'assistant.finalized',
  'tool.started',
  'tool.progress',
  'tool.completed',
  'input.requested',
  'input.resolved',
  'plan.upserted',
  'ui.blocks_updated',
  'run.cancelled',
  'run.completed',
  'run.failed',
  'run.interrupted',
  'run.retried',
  'memory.flushed',
  'work.started',
  'work.updated',
  'work.completed',
  'error.raised',
] as const;

export type AgentThreadEventType = (typeof AGENT_THREAD_EVENT_TYPES)[number];

const AGENT_THREAD_TIMELINE_ENTRY_KINDS = [
  'assistant',
  'input',
  'message',
  'plan',
  'tool',
  'work',
  'system',
  'error',
] as const;

type AgentThreadTimelineEntryKind =
  (typeof AGENT_THREAD_TIMELINE_ENTRY_KINDS)[number];

const AGENT_SESSION_BINDING_STATUSES = [
  'idle',
  'running',
  'waiting_input',
  'completed',
  'failed',
  'cancelled',
] as const;

export type AgentSessionBindingStatus =
  (typeof AGENT_SESSION_BINDING_STATUSES)[number];

export interface AgentPendingApproval {
  requestId: string;
  requestKind: string;
  detail?: string;
  createdAt: string;
}

interface AgentInputOption {
  id: string;
  label: string;
  description?: string;
}

export interface AgentPendingInputRequest {
  requestId: string;
  runId?: string;
  title: string;
  prompt: string;
  allowFreeText?: boolean;
  dismissible?: boolean;
  isMultiSelect?: boolean;
  maxSelections?: number;
  recommendedOptionId?: string;
  options: AgentInputOption[];
  questions?: AgentInputRequestQuestion[];
  fieldId?: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

export interface AgentThreadActiveRun {
  runId: string;
  model?: string;
  status: string;
  startedAt?: string;
  completedAt?: string;
  /** Failure text of the run's execution, when no thread event carried one. */
  error?: string;
  /** What a run on a member's computer wrote so far. Added on read. */
  liveText?: string;
}

export interface AgentThreadLatestPlan {
  id: string;
  explanation?: string;
  createdAt: string;
  updatedAt: string;
  content?: string;
  steps?: Record<string, unknown>[];
  status?: string;
  awaitingApproval?: boolean;
  lastReviewAction?: string;
  revisionNote?: string;
  approvedAt?: string;
}

export interface AgentThreadUiBlocksState {
  operation: AgentDashboardOperation | string;
  blocks?: Record<string, unknown>[];
  blockIds?: string[];
  updatedAt?: string;
}

export interface AgentThreadLastAssistantMessage {
  messageId: string;
  content: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

export interface AgentThreadTimelineEntry {
  id: string;
  kind: AgentThreadTimelineEntryKind;
  label: string;
  detail?: string;
  status?: string;
  runId?: string | null;
  toolName?: string;
  requestId?: string;
  role?: string;
  payload?: Record<string, unknown>;
  createdAt: string;
  sequence: number;
}

export interface AgentTurnReplyQuery {
  actor: BrandAccessActor;
  runId: string;
  threadId: string;
}

/** One request; a grouped one lists every question under `questions`. */
interface AgentTurnQuestion {
  allowFreeText?: boolean;
  isMultiSelect?: boolean;
  maxSelections?: number;
  options: AgentPendingInputRequest['options'];
  prompt: string;
  questions?: AgentInputRequestQuestion[];
  requestId: string;
  title: string;
}

/** Where one turn stands, and its answer once it has one. */
export interface AgentTurnReply {
  answer: string | null;
  error: string | null;
  questions: AgentTurnQuestion[];
  runId: string;
  status: 'queued' | AgentRuntimeState;
  threadId: string;
}
