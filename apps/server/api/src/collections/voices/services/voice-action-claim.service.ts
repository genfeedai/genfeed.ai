import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { SharedService } from '@api/shared/services/shared/shared.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { IngredientCategory, IngredientStatus } from '@genfeedai/contracts';
import { Traced } from '@libs/tracing/traced';
import { ConflictException, Inject, Injectable } from '@nestjs/common';

export type VoiceActionClaimPrisma = Pick<
  PrismaService,
  'ingredient' | 'mediaGenerationDispatch'
>;

type VoiceAction = {
  ingredientId: string;
  organizationId: string;
  sourceActionId: string;
};

const LIVE_STATUSES = [
  IngredientStatus.PROCESSING,
  IngredientStatus.GENERATED,
  IngredientStatus.VALIDATED,
];
const MAX_CLAIM_ATTEMPTS = 3;

/**
 * One action id owns one voice at a time. A voice that failed or was deleted
 * gives its place to the next request, which is how a retry works.
 */
@Traced()
@Injectable()
export class VoiceActionClaimService {
  constructor(
    @Inject(PrismaService)
    private readonly prisma: VoiceActionClaimPrisma,
    private readonly sharedService: SharedService,
  ) {}

  /** Saves a new voice, unless another request got there first. */
  async createVoice(
    user: User,
    documents: Parameters<SharedService['createMediaDocuments']>[1],
  ): Promise<{ ingredientId: string; isNew: boolean }> {
    const { ingredientData } = await this.sharedService.createMediaDocuments(
      user,
      documents,
    );
    const ingredientId = String(ingredientData.id);
    const { organizationId } = user;
    const { sourceActionId } = documents;
    if (!sourceActionId) return { ingredientId, isNew: true };
    const owner = await this.resolveOwner({
      ingredientId,
      organizationId,
      sourceActionId,
    });
    if (owner === ingredientId) return { ingredientId, isNew: true };
    await this.prisma.ingredient.updateMany({
      data: { isDeleted: true },
      where: scopedWhere(organizationId, {
        id: ingredientId,
        isDeleted: false,
      }),
    });
    return { ingredientId: owner, isNew: false };
  }

  /** The voice that owns the action: this one, or the one that got there first. */
  async resolveOwner(action: VoiceAction): Promise<string> {
    const { ingredientId, organizationId, sourceActionId } = action;
    for (let attempt = 0; attempt < MAX_CLAIM_ATTEMPTS; attempt += 1) {
      const inserted = await this.prisma.mediaGenerationDispatch.createMany({
        data: [
          {
            category: IngredientCategory.VOICE,
            ingredientId,
            ingredientIds: [ingredientId],
            organizationId,
            sourceActionId,
            submission: 'pending',
          },
        ],
        skipDuplicates: true,
      });
      if (inserted.count === 1) return ingredientId;
      const claim = await this.prisma.mediaGenerationDispatch.findUnique({
        where: {
          organizationId_category_sourceActionId: {
            category: IngredientCategory.VOICE,
            organizationId: action.organizationId,
            sourceActionId,
          },
        },
      });
      if (!claim) continue;
      if (claim.ingredientId === ingredientId) return ingredientId;
      const owner = await this.prisma.ingredient.findFirst({
        select: { id: true },
        where: scopedWhere(organizationId, {
          id: claim.ingredientId,
          isDeleted: false,
          status: { in: LIVE_STATUSES },
        }),
      });
      if (owner) return owner.id;
      // `start` touches the row, so an old job that wakes up now wins here.
      const taken = await this.prisma.mediaGenerationDispatch.updateMany({
        data: {
          ingredientId,
          ingredientIds: [ingredientId],
          submission: 'pending',
        },
        where: {
          category: IngredientCategory.VOICE,
          ingredientId: claim.ingredientId,
          organizationId: action.organizationId,
          sourceActionId,
          updatedAt: claim.updatedAt,
        },
      });
      if (taken.count === 1) return ingredientId;
    }
    throw new ConflictException(
      'This voice request is already being processed. Try again in a moment.',
    );
  }

  /**
   * Called before a job speaks. False when a newer request took the action over
   * while this voice was failed, so its late retry must not speak or charge.
   */
  async start(action: VoiceAction): Promise<boolean> {
    const { ingredientId, organizationId } = action;
    // Live again before the claim is touched: a request that reads the claim
    // after this sees a voice in progress, one that read it before loses.
    const revived = await this.prisma.ingredient.updateMany({
      data: { status: IngredientStatus.PROCESSING },
      where: scopedWhere(organizationId, {
        id: ingredientId,
        isDeleted: false,
        status: IngredientStatus.FAILED,
      }),
    });
    let isOwner = false;
    try {
      isOwner = await this.touch(action);
    } finally {
      if (!isOwner && revived.count === 1)
        await this.prisma.ingredient.updateMany({
          data: { status: IngredientStatus.FAILED },
          where: scopedWhere(organizationId, {
            id: ingredientId,
            isDeleted: false,
            s3Key: null,
          }),
        });
    }
    return isOwner;
  }

  /** Marks the action as started if this voice owns it, or can take it. */
  private async touch(action: VoiceAction): Promise<boolean> {
    const { ingredientId, sourceActionId } = action;
    const touched = await this.prisma.mediaGenerationDispatch.updateMany({
      data: { submission: 'started' },
      where: {
        category: IngredientCategory.VOICE,
        ingredientId,
        organizationId: action.organizationId,
        sourceActionId,
      },
    });
    return (
      touched.count === 1 || (await this.resolveOwner(action)) === ingredientId
    );
  }
}
