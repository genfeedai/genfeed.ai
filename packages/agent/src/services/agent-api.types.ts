import type {
  ModelCategory,
  ReviewRejectionReason,
} from '@genfeedai/contracts';
import type {
  AgentGenerationQuote,
  AgentGenerationQuoteRequest,
  AgentStudioHandoffPayload,
  IModel,
} from '@genfeedai/contracts/interfaces';
import type { GenerationHarnessReceipt } from '@genfeedai/contracts/interfaces/content/generation-harness.interface';

export interface CredentialMentionItem {
  id: string;
  handle: string;
  name: string;
  platform: string;
  avatar: string | null;
}

export interface AgentInstallReadiness {
  authMode: 'better_auth' | 'none';
  billingMode: 'cloud_billing' | 'oss_local';
  localTools: {
    anyDetected: boolean;
    claude: boolean;
    codex: boolean;
    detected: string[];
  };
  providers: {
    anyConfigured: boolean;
    configured: string[];
    fal: boolean;
    imageGenerationReady: boolean;
    openai: boolean;
    openrouter: boolean;
    replicate: boolean;
    textGenerationReady: boolean;
  };
  ui: {
    showBilling: boolean;
    showCloudUpgradeCta: boolean;
    showCredits: boolean;
    showPricing: boolean;
  };
  workspace: {
    brandId: string | null;
    hasBrand: boolean;
    hasOrganization: boolean;
    organizationId: string | null;
  };
}

export type GenerationModel = IModel;

export interface GetGenerationModelsParams {
  category?: ModelCategory;
  organizationId?: string;
}

export interface GenerateIngredientResult {
  generationHarness?: GenerationHarnessReceipt;
  id: string;
  url?: string;
}

/**
 * `POST /router/estimate-generation-credits` request/response (#4672
 * Manual-mode review card, #4813 billing parity). Shapes live in contracts so
 * the server quote and this client speak one type.
 */
export type EstimateGenerationCreditsParams = AgentGenerationQuoteRequest;
export type EstimateGenerationCreditsResult = AgentGenerationQuote;

/**
 * `POST /agent/studio-handoff` request (#4670 Open in Studio). The Agent
 * supplies exactly what it already resolved — prompt, concrete model,
 * applicable parameters — never `organizationId`/`userId`; the server
 * derives those from the authenticated request.
 */
export type CreateAgentStudioHandoffParams = AgentStudioHandoffPayload;

export interface CreateAgentStudioHandoffResult {
  /** Opaque handoff id — the only thing that belongs in the Studio generate URL. */
  id: string;
}

export interface AgentGeneratedAsset {
  generationHarness?: GenerationHarnessReceipt;
  category?: string;
  cdnUrl?: string;
  createdAt?: string;
  /** Provider-reported 0-100, when the generation path writes it. */
  generationProgress?: number;
  height?: number;
  id: string;
  model?: string;
  status: string;
  url?: string;
  width?: number;
}

export interface AgentClonedVoice {
  id: string;
  metadataLabel?: string;
  provider?: string;
  cloneStatus?: string;
  sampleAudioUrl?: string;
}

export interface WorkflowInterfaceField {
  defaultValue?: unknown;
  description?: string;
  label?: string;
  required?: boolean;
  type: string;
  validation?: Record<string, unknown>;
}

export interface WorkflowInterfaceSchema {
  inputs: Record<string, WorkflowInterfaceField>;
  outputs: Record<string, WorkflowInterfaceField>;
}

export interface WorkflowTriggerScope {
  expectedContextVersion: number;
  threadId: string;
}

export interface TurboRunItemDecision {
  action: 'approve' | 'reject';
  feedback?: string;
  rejectionReason?: ReviewRejectionReason;
}

export interface ManualReviewTurboRunPayload {
  brandId: string;
  items: Array<{
    caption?: string;
    format: string;
    ingredientId?: string;
    label?: string;
    mediaUrl?: string;
    platform?: string;
    prompt?: string;
    sourceActionId?: string;
    sourceWorkflowId?: string;
    sourceWorkflowName?: string;
  }>;
}

export interface PresignedUploadResponse {
  data: {
    id: string;
    attributes: {
      publicUrl: string;
      s3Key: string;
      uploadUrl: string;
    };
  };
}
