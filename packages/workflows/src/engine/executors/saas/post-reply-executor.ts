import type { ExecutableNode } from '../../types';
import { deriveWorkflowActionIdempotencyKey } from '../../utils/idempotency';
import {
  BaseExecutor,
  type ExecutorInput,
  type ExecutorOutput,
} from '../base-executor';

export type ReplyPlatform =
  | 'twitter'
  | 'instagram'
  | 'threads'
  | 'facebook'
  | 'linkedin'
  | 'youtube';

/** What became of the reply: posted, queued as an Inbox draft, or not needed. */
export type PostReplyStatus = 'drafted' | 'sent' | 'skipped';

export interface PostReplyConfig {
  /** Platform to reply on */
  platform: ReplyPlatform;
  /** Durable social inbox conversation id */
  conversationId?: string;
  /** The post/tweet ID to reply to (can come from input) */
  postId?: string;
  /** Reply text (can come from input) */
  text?: string;
  /** Optional media URL to attach */
  mediaUrl?: string;
  /**
   * Post the reply as soon as the node runs. Off queues it as an Inbox draft
   * for a member to review. Absent means on.
   */
  isAutoSendEnabled?: boolean;
}

export interface PostReplyResult {
  /** Whether the reply was posted successfully */
  success: boolean;
  /** The ID of the reply post */
  replyId?: string;
  /** URL of the reply post */
  replyUrl?: string;
  /** Platform the reply was posted on */
  platform: ReplyPlatform;
  /** The original post ID that was replied to */
  originalPostId: string;
  /** Posted, queued as an Inbox draft, or skipped (already answered). */
  status: PostReplyStatus;
  /** Why the reply was drafted or skipped instead of posted. */
  reason?: string;
  /** Error message if failed */
  error?: string;
}

/**
 * Function signature for the injected reply publisher.
 * The NestJS service layer injects the actual implementation at runtime.
 */
export type ReplyPublisher = (params: {
  organizationId: string;
  userId: string;
  /** The brand ID associated with this action. Use this instead of userId for brand-scoped operations. */
  brandId?: string;
  /**
   * Which of the brand's accounts on this platform replies. A brand may hold
   * several; omitted replies as the brand's default account.
   */
  credentialId?: string;
  conversationId?: string;
  idempotencyKey?: string;
  platform: ReplyPlatform;
  postId: string;
  text: string;
  workflowRunId: string;
  /** The workflow and the exact version that runs, for the member consent check. */
  workflowId: string;
  workflowVersionId: string;
  mediaUrl?: string;
  /** False queues the reply as an Inbox draft instead of posting it. */
  isAutoSendEnabled: boolean;
}) => Promise<{
  replyId: string;
  replyUrl: string;
  /** Absent means the reply was posted. */
  status?: PostReplyStatus;
  reason?: string;
}>;

/**
 * Post Reply Executor
 *
 * Replies to a social media post on the specified platform.
 * Requires a ReplyPublisher to be injected at runtime.
 *
 * Node Type: postReply
 */
export class PostReplyExecutor extends BaseExecutor {
  readonly nodeType = 'postReply';
  private publisher: ReplyPublisher | null = null;

  setPublisher(publisher: ReplyPublisher): void {
    this.publisher = publisher;
  }

  validate(node: ExecutableNode): { valid: boolean; errors: string[] } {
    const baseValidation = super.validate(node);
    const errors = [...baseValidation.errors];

    const platform = node.config.platform;
    const validPlatforms: ReplyPlatform[] = [
      'twitter',
      'instagram',
      'threads',
      'facebook',
      'linkedin',
      'youtube',
    ];
    if (!platform || !validPlatforms.includes(platform as ReplyPlatform)) {
      errors.push(
        `Invalid platform. Must be one of: ${validPlatforms.join(', ')}`,
      );
    }

    return { errors, valid: errors.length === 0 };
  }

  async execute(input: ExecutorInput): Promise<ExecutorOutput> {
    const { node, inputs, context } = input;

    if (!this.publisher) {
      throw new Error('Reply publisher not configured');
    }

    const platform = this.getRequiredConfig<ReplyPlatform>(
      node.config,
      'platform',
    );

    // postId and text can come from config or from connected inputs
    const postId = this.getConfigOrInputString(node, inputs, 'postId');
    const text = this.getConfigOrInputString(node, inputs, 'text');

    if (!postId) {
      throw new Error('Post ID is required (via config or input)');
    }
    if (!text) {
      throw new Error('Reply text is required (via config or input)');
    }

    const mediaUrl = this.getConfigOrInputString(node, inputs, 'mediaUrl');
    const conversationId = this.getConfigOrInputString(
      node,
      inputs,
      'conversationId',
    );
    const idempotencyKey = deriveWorkflowActionIdempotencyKey({
      actionId: this.nodeType,
      executionId: context.executionId,
      nodeId: node.id,
    });

    const result = await this.publisher({
      brandId: node.config.brandId as string | undefined,
      conversationId,
      credentialId: node.config.credentialId as string | undefined,
      idempotencyKey,
      isAutoSendEnabled: node.config.isAutoSendEnabled !== false,
      mediaUrl,
      organizationId: context.organizationId,
      platform,
      postId,
      text,
      userId: context.userId,
      workflowId: context.workflowId,
      workflowRunId: context.runId,
      workflowVersionId: context.workflowVersionId,
    });
    const status = result.status ?? 'sent';

    const replyResult: PostReplyResult = {
      originalPostId: postId,
      platform,
      replyId: result.replyId,
      replyUrl: result.replyUrl,
      status,
      success: true,
      ...(result.reason ? { reason: result.reason } : {}),
    };

    return {
      data: replyResult,
      metadata: {
        platform,
        replyId: result.replyId,
        replyUrl: result.replyUrl,
        status,
      },
    };
  }

  estimateCost(_node: ExecutableNode): number {
    return 1;
  }
}
