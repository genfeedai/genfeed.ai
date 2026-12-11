import { INGREDIENT_PROCESSING_TIMEOUT_MS } from '@api/collections/ingredients/constants/processing-timeout.constants';
import {
  type MediaClaimOwner,
  type MediaClaimPrisma,
  MediaGenerationDispatchClaims,
} from '@api/collections/ingredients/services/media-generation-dispatch-claims';
import type { VideoGenerationContext } from '@api/collections/videos/services/video-generation.types';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { IngredientCategory } from '@genfeedai/contracts';
import { Traced } from '@libs/tracing/traced';
import { ConflictException, Inject, Injectable } from '@nestjs/common';

type DispatchContext = {
  createVideoDto: Pick<
    VideoGenerationContext['createVideoDto'],
    'sourceActionId' | 'outputs'
  >;
  user: Pick<VideoGenerationContext['user'], 'organizationId'>;
  ingredientData: Pick<VideoGenerationContext['ingredientData'], 'id'>;
};

export class VideoGenerationAlreadyClaimedError extends ConflictException {
  constructor() {
    super({
      code: 'VIDEO_SUBMISSION_UNRESOLVED',
      message:
        'This video request is already being processed or its provider outcome is unconfirmed. Start a new request to generate again.',
    });
  }
}

/** Video requests: see `MediaGenerationDispatchClaims` for the rules. */
@Traced()
@Injectable()
export class VideoGenerationDispatchClaimService {
  private readonly claims: MediaGenerationDispatchClaims;

  constructor(
    @Inject(PrismaService)
    prisma: MediaClaimPrisma,
  ) {
    this.claims = new MediaGenerationDispatchClaims(prisma, {
      category: IngredientCategory.VIDEO,
      placeholderTimeoutMs: INGREDIENT_PROCESSING_TIMEOUT_MS,
      fenceLegacyFailures: true,
    });
  }

  private owner(context: DispatchContext): MediaClaimOwner | null {
    const sourceActionId = context.createVideoDto.sourceActionId;
    if (!sourceActionId) return null;
    return {
      organizationId: context.user.organizationId,
      sourceActionId,
      ingredientId: context.ingredientData.id.toString(),
    };
  }

  findReplay(organizationId: string, sourceActionId: string) {
    return this.claims.findReplay(organizationId, sourceActionId);
  }

  async claim(context: DispatchContext): Promise<boolean> {
    const owner = this.owner(context);
    if (!owner) return true;
    return this.claims.claim(owner, context.createVideoDto.outputs || 1);
  }

  async bindOutputs(
    context: DispatchContext,
    ingredientIds: readonly string[],
  ): Promise<void> {
    const owner = this.owner(context);
    if (owner && !(await this.claims.bindOutputs(owner, ingredientIds)))
      throw new VideoGenerationAlreadyClaimedError();
  }

  /**
   * Durable record, written before the provider POST, that a submission is
   * about to begin. Fails closed: when this claim no longer owns the source
   * action, the POST must not be sent.
   */
  async markSubmissionStarted(context: DispatchContext): Promise<void> {
    const owner = this.owner(context);
    if (owner && !(await this.claims.markSubmissionStarted(owner)))
      throw new VideoGenerationAlreadyClaimedError();
  }

  async releaseFailed(context: DispatchContext): Promise<void> {
    const owner = this.owner(context);
    if (owner) await this.claims.releaseFailed(owner);
  }
}
