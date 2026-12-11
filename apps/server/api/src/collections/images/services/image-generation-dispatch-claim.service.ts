import type { ImageGenerationContext } from '@api/collections/images/services/image-generation.types';
import { INGREDIENT_IMAGE_PROCESSING_TIMEOUT_MS } from '@api/collections/ingredients/constants/processing-timeout.constants';
import {
  type MediaClaimOwner,
  type MediaClaimPrisma,
  MediaGenerationDispatchClaims,
} from '@api/collections/ingredients/services/media-generation-dispatch-claims';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { IngredientCategory } from '@genfeedai/contracts';
import { Traced } from '@libs/tracing/traced';
import { ConflictException, Inject, Injectable, Logger } from '@nestjs/common';

export type ImageDispatchContext = {
  createImageDto: Pick<
    ImageGenerationContext['createImageDto'],
    'sourceActionId'
  >;
  user: Pick<ImageGenerationContext['user'], 'organizationId'>;
  ingredientData: Pick<ImageGenerationContext['ingredientData'], 'id'>;
  outputs: number;
};

export class ImageGenerationAlreadyClaimedError extends ConflictException {
  constructor() {
    super({
      code: 'IMAGE_SUBMISSION_UNRESOLVED',
      message:
        'This image request is already being processed or its provider outcome is unconfirmed. Start a new request to generate again.',
    });
  }
}

/** Image requests: see `MediaGenerationDispatchClaims` for the rules. */
@Traced()
@Injectable()
export class ImageGenerationDispatchClaimService {
  private readonly claims: MediaGenerationDispatchClaims;
  private readonly logger = new Logger(
    ImageGenerationDispatchClaimService.name,
  );
  private readonly uncertainOutputs = new WeakMap<object, Set<string>>();

  constructor(
    @Inject(PrismaService)
    prisma: MediaClaimPrisma,
  ) {
    this.claims = new MediaGenerationDispatchClaims(prisma, {
      category: IngredientCategory.IMAGE,
      placeholderTimeoutMs: INGREDIENT_IMAGE_PROCESSING_TIMEOUT_MS,
      fenceLegacyFailures: false,
    });
  }

  private owner(context: ImageDispatchContext): MediaClaimOwner | null {
    const sourceActionId = context.createImageDto.sourceActionId;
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

  async claim(context: ImageDispatchContext): Promise<boolean> {
    const owner = this.owner(context);
    if (!owner) return true;
    return this.claims.claim(owner, Math.max(context.outputs, 1));
  }

  async bindOutput(
    context: ImageDispatchContext,
    ingredientId: string,
  ): Promise<void> {
    const owner = this.owner(context);
    if (owner && !(await this.claims.bindOutputs(owner, [ingredientId])))
      throw new ImageGenerationAlreadyClaimedError();
  }

  /** Written before each provider POST; the POST is not sent when the claim is not owned. */
  async markSubmissionStarted(context: ImageDispatchContext): Promise<void> {
    const owner = this.owner(context);
    if (owner && !(await this.claims.markSubmissionStarted(owner)))
      throw new ImageGenerationAlreadyClaimedError();
  }

  /** True when a provider POST already began for this request, so a job retry must not send another. */
  isSubmissionStarted(context: ImageDispatchContext): Promise<boolean> {
    const owner = this.owner(context);
    return owner
      ? this.claims.isSubmissionStarted(
          owner.organizationId,
          owner.sourceActionId,
        )
      : Promise.resolve(false);
  }

  async releaseFailed(context: ImageDispatchContext): Promise<void> {
    const owner = this.owner(context);
    if (owner) await this.claims.releaseFailed(owner);
  }

  /** A provider outcome is unknown for this output: the claim stays fenced. */
  markUncertain(context: ImageDispatchContext, ingredientId: string): void {
    const ids = this.uncertainOutputs.get(context) ?? new Set<string>();
    ids.add(ingredientId);
    this.uncertainOutputs.set(context, ids);
  }

  /**
   * A confirmed failure reopens the source action only while no output of the
   * request was accepted or left uncertain. A failed release is logged, never
   * thrown: it must not replace the error the request needs.
   */
  async releaseIfUnfenced(
    context: ImageDispatchContext,
    acceptedOutputs?: ReadonlySet<string>,
  ): Promise<void> {
    if (acceptedOutputs?.size || this.uncertainOutputs.get(context)?.size)
      return;
    try {
      await this.releaseFailed(context);
    } catch (error: unknown) {
      this.logger.error('Image dispatch claim release failed', error);
    }
  }
}
