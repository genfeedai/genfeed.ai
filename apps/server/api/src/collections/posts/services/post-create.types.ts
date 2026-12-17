import type { CreatePostDto } from '@api/collections/posts/dto/create-post.dto';
import type {
  CredentialPlatform,
  TargetExecutionState,
  TargetValidationState,
} from '@genfeedai/contracts';
import type { KnowledgeReceipt } from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';

export type PostCreateInput = Omit<CreatePostDto, 'credentialId'> & {
  agentContextSource?: string;
  agentContextVersion?: number;
  workflowExecutionId?: string;
  agentStrategyId?: string;
  agentThreadId?: string;
  brandId?: string;
  brandedReceiptState?: string;
  credentialId?: string | null;
  language?: string;
  organizationId?: string;
  originalPostId?: string;
  platform?: CredentialPlatform;
  knowledgeReceipts?: KnowledgeReceipt[];
  promptUsed?: string;
  publishIntent?: string;
  reviewEvents?: Record<string, unknown>[];
  reviewFeedback?: string;
  sourceActionId?: string;
  sourceWorkflowId?: string;
  sourceWorkflowName?: string;
  targetAttachments?: Prisma.InputJsonValue;
  targetExecutionState?: TargetExecutionState;
  targetIdempotencyKey?: string;
  targetSettings?: Prisma.InputJsonValue;
  targetValidationIssues?: string[];
  targetValidationState?: TargetValidationState;
  userId?: string;
};
