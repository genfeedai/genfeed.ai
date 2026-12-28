import { LearningDecisionService } from '@api/collections/content-learning/services/learning-decision.service';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import {
  AGENT_WORKING_DRAFT_SOURCE,
  assertAgentPostRoom,
} from '@api/collections/posts/services/agent-post-limit.util';
import { PostsService } from '@api/collections/posts/services/posts.service';
import type {
  BrandedTextRunOutcomeV1,
  BrandedTextRunSpecV1,
} from '@api/endpoints/ai-actions/branded-text-actions.types';
import {
  MISSING_PROVIDER_KEY_CODE,
  MissingProviderKeyException,
} from '@api/helpers/exceptions/missing-provider-key/missing-provider-key.exception';
import { BrandedGenerationArtifactMaterialService } from '@api/services/branded-generation-receipts/branded-generation-artifact-material.service';
import { hashBrandedGenerationTextV1 } from '@api/services/branded-generation-receipts/branded-generation-hash.util';
import { resolveAccountlessLearningReceipt } from '@api/services/branded-text-generation/accountless-learning-receipt.util';
import { BrandedModeResolverService } from '@api/services/branded-text-generation/branded-mode-resolver.service';
import { BrandedTextGenerationService } from '@api/services/branded-text-generation/branded-text-generation.service';
import type { BrandedTextGenerationRequestV1 } from '@api/services/branded-text-generation/branded-text-generation.types';
import { TextTaskModelService } from '@api/services/text-task-model/text-task-model.service';
import {
  PostCategory,
  PostFormat,
  TargetExecutionState,
  toPrismaCredentialPlatform,
} from '@genfeedai/contracts';
import type { TextReceiptState } from '@genfeedai/contracts/interfaces';
import type { BrandedGenerationReceiptV1 } from '@genfeedai/contracts/interfaces/content/branded-generation.interface';
import {
  joinReplyVariants,
  splitReplyVariants,
} from '@genfeedai/helpers/content/text-action/reply-variants.helper';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const FAILURE_MESSAGES: Readonly<Record<string, string>> = {
  artifact_bind_failed: 'The result could not be saved. Try again.',
  artifact_persist_failed: 'The result could not be saved. Try again.',
  provider_attempt_ref_unavailable:
    'The text provider did not accept the request. Try again.',
  provider_output_empty: 'The text provider returned nothing. Try again.',
};

const BRAND_KIT_REPAIR_MESSAGES: Readonly<Partial<Record<string, string>>> = {
  integrity_content_scope_mismatch:
    'This Brand Kit revision does not match the selected brand. Open Settings → Brand Kit for this brand, scan its website or create a new draft, and have a workspace owner or admin approve the revision before trying again.',
  integrity_snapshot_schema_invalid:
    'This Brand Kit has saved fields that generation cannot read. Open Settings → Brand Kit, correct the saved fields, and have a workspace owner or admin approve the revision before trying again.',
};

/**
 * The budget failure names its numbers and longest fields on the receipt, so
 * the person sees what to shorten instead of a bare reason code.
 */
function readBudgetExceededMessage(
  receipt: BrandedGenerationReceiptV1,
): string | undefined {
  const detail = receipt.diagnostics.find(
    (diagnostic) =>
      diagnostic.code === 'context_budget_exceeded' &&
      diagnostic.severity === 'error',
  )?.message;
  return detail &&
    detail !== 'Required generation context could not be compiled.'
    ? `Your brand voice could not be applied. ${detail} Open Settings → Brand Kit, shorten them, and have a workspace owner or admin approve the revision before trying again. Nothing was written.`
    : undefined;
}

/** A completed seam outcome is `ready`, `needs_review` or still `checking`; anything else reads as review. */
function completedReceiptState(state: string): TextReceiptState {
  return state === 'ready' || state === 'checking' ? state : 'needs_review';
}

/**
 * Runs one branded text generation for an agent text action (#4343, #4342,
 * #5786). Every run goes through the branded seam: the server resolves the
 * mode (the approved kit, else the brand's provisional draft), makes one
 * receipt-backed provider call, saves the gate-normalized answer as the
 * receipt's draft artifact, and answers a repeat of the same `requestKey` from
 * the receipt without a new call. A stopped seam never falls back to an
 * unreceipted call.
 */
@Traced()
@Injectable()
export class BrandedTextRunnerService {
  constructor(
    private readonly branded: BrandedTextGenerationService,
    private readonly modeResolver: BrandedModeResolverService,
    private readonly posts: PostsService,
    private readonly learningDecisions: LearningDecisionService,
    private readonly textTaskModel: TextTaskModelService,
    private readonly material: BrandedGenerationArtifactMaterialService,
    private readonly credentials: CredentialsService,
  ) {}

  async run(spec: BrandedTextRunSpecV1): Promise<BrandedTextRunOutcomeV1> {
    const { actor, gate } = spec;
    if (spec.agentRun)
      await assertAgentPostRoom(this.posts.prisma, {
        ...spec.agentRun,
        organizationId: actor.organizationId,
      });
    const model = await this.textTaskModel.resolve(spec.task, {
      brandId: spec.brandId,
      explicit: spec.pickedModel,
      organizationId: actor.organizationId,
      platform: spec.platform,
      userId: spec.defaultsUserId,
    });
    const isThread = spec.contentType === 'thread';
    const brandMode = await this.modeResolver.resolve(actor, spec.brandId);
    const request: BrandedTextGenerationRequestV1 = {
      initiatingActor: actor,
      input: {
        schemaVersion: 1,
        actorId: actor.userId,
        organizationId: actor.organizationId,
        brandId: spec.brandId,
        requestKey: spec.requestKey,
        candidateIndex: 0,
        surface: 'agent',
        contentType: spec.contentType,
        format: isThread ? 'thread' : 'text',
        ...brandMode,
        originalPrompt: spec.prompt,
        provider: 'openrouter',
        model,
        generationParameters: spec.generation,
        platform: spec.platform,
        objective: 'engagement',
        knowledgeSourceIds: spec.knowledgeSourceIds ?? [],
        knowledgeSpaceIds: spec.knowledgeSpaceIds ?? [],
      },
      privateLearning: await resolveAccountlessLearningReceipt(
        this.learningDecisions,
        {
          brandId: spec.brandId,
          organizationId: actor.organizationId,
          originalPrompt: spec.sourceText,
        },
      ),
      resolveApiKey: async () => undefined,
      acceptText: (raw) => gate.normalize(raw) !== null,
      persistText: async (raw) =>
        isThread
          ? this.persistThread(spec, gate.normalize(raw) ?? raw)
          : this.persistPost(spec, gate.normalize(raw) ?? raw),
    };
    const outcome = await (isThread
      ? this.branded.generateThread(request)
      : this.branded.generate(request)
    ).catch((error: unknown) => {
      if (error instanceof MissingProviderKeyException) return error;
      throw error;
    });

    if (outcome instanceof MissingProviderKeyException) {
      return {
        kind: 'failed',
        code: 'provider_unavailable',
        message: `${outcome.message}. Add it to the server environment, then try again.`,
        reasonCode: MISSING_PROVIDER_KEY_CODE,
      };
    }

    if (outcome.kind === 'in_progress') {
      return {
        kind: 'failed',
        code: 'in_progress',
        message:
          'This request is already running. Wait a moment, then try again.',
        receiptId: outcome.receipt.id,
      };
    }
    if (outcome.kind === 'stopped') {
      const receiptId = outcome.receipt.id;
      if (outcome.reasonCode === 'channel_limit_exceeded') {
        return {
          kind: 'rejected',
          receiptId,
          hasNewDispatch: outcome.hasNewDispatch,
        };
      }
      const message = FAILURE_MESSAGES[outcome.reasonCode];
      return message
        ? {
            kind: 'failed',
            code: 'provider_unavailable',
            message,
            hasNewDispatch: outcome.hasNewDispatch,
            reasonCode: outcome.reasonCode,
            receiptId,
          }
        : {
            kind: 'failed',
            code: 'blocked',
            message:
              BRAND_KIT_REPAIR_MESSAGES[outcome.reasonCode] ??
              (outcome.reasonCode === 'context_budget_exceeded'
                ? readBudgetExceededMessage(outcome.receipt)
                : undefined) ??
              `Your brand voice could not be applied (${outcome.reasonCode}). Nothing was written.`,
            hasNewDispatch: outcome.hasNewDispatch,
            reasonCode: outcome.reasonCode,
            receiptId,
          };
    }
    const text =
      outcome.text === null
        ? isThread
          ? await this.readSavedThread(spec, outcome.postId, outcome.receipt)
          : await this.readSavedText(spec, outcome.postId, outcome.receipt)
        : gate.normalize(outcome.text);
    if (text === null) {
      return {
        kind: 'failed',
        code: 'blocked',
        message:
          'The saved result is no longer available. Run the action again.',
        hasNewDispatch: outcome.hasNewDispatch,
        reasonCode: 'receipt_artifact_not_found',
        receiptId: outcome.receipt.id,
      };
    }
    return {
      kind: 'completed',
      hasNewDispatch: outcome.hasNewDispatch,
      isReplayed: !outcome.hasNewDispatch,
      model,
      postId: outcome.postId,
      receiptId: outcome.receipt.id,
      receiptState: completedReceiptState(outcome.receipt.state),
      text,
    };
  }

  private async persistPost(
    spec: BrandedTextRunSpecV1,
    text: string,
  ): Promise<{ postId: string }> {
    const credentialId = await this.resolveDraftCredentialId(spec);
    const post = await this.posts.create(
      this.draftInput(spec, text, credentialId),
    );
    return { postId: String(post.id) };
  }

  /**
   * Saves each segment as its own post: the first is the thread root, the
   * rest are its ordered replies, so the receipt binds the whole thread and
   * the publisher posts it as a reply chain.
   */
  private async persistThread(
    spec: BrandedTextRunSpecV1,
    text: string,
  ): Promise<{ postId: string }> {
    const [first, ...replies] = splitReplyVariants(text);
    const credentialId = await this.resolveDraftCredentialId(spec);
    const root = await this.posts.create({
      ...this.draftInput(spec, first ?? text, credentialId),
      format: PostFormat.THREAD,
      order: 0,
    });
    const rootId = String(root.id);
    try {
      for (const [index, description] of replies.entries())
        await this.posts.create({
          ...this.draftInput(spec, description, credentialId),
          format: PostFormat.THREAD,
          order: index + 1,
          parentId: rootId,
          sourceActionId: `${spec.requestKey}:post:${index + 1}`,
        });
    } catch (error: unknown) {
      // A partly written thread is a draft nothing refers to: the receipt
      // fails without a draft id when a segment write fails.
      await this.posts.remove(rootId).catch(() => undefined);
      throw error;
    }
    return { postId: rootId };
  }

  /**
   * The account a draft is for. A brand with exactly one connected account on
   * the platform has no other place the post can go, so the draft is bound to
   * it and its page shows that account's picture and handle. With none, or
   * several, the draft stays unbound until someone picks the account.
   */
  private async resolveDraftCredentialId(
    spec: BrandedTextRunSpecV1,
  ): Promise<string | undefined> {
    const platform = toPrismaCredentialPlatform(spec.platform);
    if (!platform) return undefined;
    const accounts = await this.credentials.find({
      brandId: spec.brandId,
      isConnected: true,
      isDeleted: false,
      organizationId: spec.actor.organizationId,
      platform,
    });
    return accounts.length === 1 ? String(accounts[0].id) : undefined;
  }

  private draftInput(
    spec: BrandedTextRunSpecV1,
    description: string,
    credentialId: string | undefined,
  ): Parameters<PostsService['create']>[0] {
    return {
      ...(spec.agentRun
        ? {
            agentStrategyId: spec.agentRun.strategyId,
            source: AGENT_WORKING_DRAFT_SOURCE,
            workflowExecutionId: spec.agentRun.workflowExecutionId,
          }
        : {}),
      brandId: spec.brandId,
      category: PostCategory.TEXT,
      credentialId,
      description,
      format: PostFormat.STANDARD,
      ingredients: [],
      label: spec.label,
      organizationId: spec.actor.organizationId,
      platform: spec.platform,
      sourceActionId: spec.requestKey,
      targetExecutionState: TargetExecutionState.DRAFT,
      userId: spec.actor.userId,
    };
  }

  /** A thread replay answers only while root and replies still hold the receipt's exact material. */
  private async readSavedThread(
    spec: BrandedTextRunSpecV1,
    postId: string,
    receipt: { artifact: { version: string } | null },
  ): Promise<string | null> {
    const binding = await this.material
      .describePostArtifact(
        {
          actorId: spec.actor.userId,
          brandId: spec.brandId,
          organizationId: spec.actor.organizationId,
        },
        postId,
      )
      .catch(() => null);
    if (!binding || binding.artifact.version !== receipt.artifact?.version)
      return null;
    const root = await this.posts.findOne(
      {
        brandId: spec.brandId,
        id: postId,
        isDeleted: false,
        organizationId: spec.actor.organizationId,
      },
      'none',
    );
    if (!root) return null;
    const replies = await this.posts.getChildren(
      postId,
      spec.actor.organizationId,
    );
    return joinReplyVariants([
      root.description,
      ...replies.map((reply) => reply.description),
    ]);
  }

  /** A replay answers from the saved draft while it still holds the receipt's exact text. */
  private async readSavedText(
    spec: BrandedTextRunSpecV1,
    postId: string,
    receipt: { artifact: { version: string } | null },
  ): Promise<string | null> {
    const post = await this.posts.findOne(
      {
        brandId: spec.brandId,
        id: postId,
        isDeleted: false,
        organizationId: spec.actor.organizationId,
      },
      'none',
    );
    if (
      !post ||
      hashBrandedGenerationTextV1(post.description) !==
        receipt.artifact?.version
    )
      return null;
    return post.description;
  }
}
