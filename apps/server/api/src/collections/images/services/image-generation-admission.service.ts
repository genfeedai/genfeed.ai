import { AssetsService } from '@api/collections/assets/services/assets.service';
import type { CreateImageDto } from '@api/collections/images/dto/create-image.dto';
import { EditImageDto } from '@api/collections/images/dto/edit-image.dto';
import {
  assertMaiImageEditControls,
  buildImageEditRecipe,
  resolveImageEditDimensions,
} from '@api/collections/images/services/image-edit-admission.util';
import type {
  ImageEditingContext,
  ImageGenerationContext,
} from '@api/collections/images/services/image-generation.types';
import { ImageGenerationCreditsService } from '@api/collections/images/services/image-generation-credits.service';
import {
  ImageGenerationAlreadyClaimedError,
  ImageGenerationDispatchClaimService,
} from '@api/collections/images/services/image-generation-dispatch-claim.service';
import { replaceDispatchReferenceIds } from '@api/collections/images/services/image-generation-dispatch-references.util';
import { ImagesService } from '@api/collections/images/services/images.service';
import type { IngredientDocument } from '@api/collections/ingredients/schemas/ingredient.schema';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { PersonasService } from '@api/collections/personas/services/personas.service';
import type {
  CharacterAdmission,
  CharacterAdmissionPath,
} from '@api/collections/personas/utils/character-admission.util';
import type { RequestWithContext as Request } from '@api/common/middleware/request-context.middleware';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { GenerationCreditReservationRequest } from '@api/helpers/utils/credits/generation-credit-reservation.util';
import { buildReferenceImageUrls } from '@api/helpers/utils/reference/reference.util';
import { isEntityId } from '@api/helpers/validation/entity-id.validator';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { resolveIngredientProcessingUrl } from '@api/services/media-urls/processing-media-url.util';
import { GenerationKindAccessService } from '@api/shared/services/generation-kind-access/generation-kind-access.service';
import { PopulatePatterns } from '@api/shared/utils/populate/populate.util';
import { IngredientCategory, IngredientStatus } from '@genfeedai/contracts';
import {
  getImageEditMaxSources,
  IMAGE_EDIT_AUTO_MODEL_KEYS,
  isFlux3AspectRatio,
  isFlux3ImageModel,
  isFlux3Resolution,
  isImageEditSize,
  isMaiImageEditModel,
} from '@genfeedai/contracts/constants';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import {
  crossOrgUnsafe,
  runWithTenantContext,
} from '@libs/prisma/tenant-context';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable, Optional } from '@nestjs/common';

const IMAGE_POPULATE = [
  PopulatePatterns.promptFull,
  PopulatePatterns.metadataFull,
  PopulatePatterns.brandMinimal,
];

@Traced()
@Injectable()
export class ImageGenerationAdmissionService {
  constructor(
    private readonly generationKinds: GenerationKindAccessService,
    private readonly assetsService: AssetsService,
    private readonly configService: ConfigService,
    private readonly creditsService: ImageGenerationCreditsService,
    private readonly imagesService: ImagesService,
    private readonly ingredientsService: IngredientsService,
    private readonly loggerService: LoggerService,
    private readonly personasService: PersonasService,
    private readonly dispatchClaims: ImageGenerationDispatchClaimService,
    @Optional()
    private readonly authorizedMediaUrls?: AuthorizedMediaUrlService,
  ) {}

  /** Refuses a new image when the organization switched images off. */
  async assertImagesAllowed(organizationId: string): Promise<void> {
    await this.generationKinds.assertGenerationKindAllowed(
      organizationId,
      'image',
    );
  }

  /**
   * URLs a provider fetches the given images from. With authorized delivery on
   * these are short-lived grants minted from the stored key; the owner is the
   * granted character's organization for an admitted shared avatar, otherwise
   * the request tenant.
   */
  private resolveSourceImageUrls(
    organizationId: string,
    ids: readonly string[],
    grantedOwners?: ReadonlyMap<string, string>,
  ): Promise<string[]> {
    return Promise.all(
      ids.map((id) => {
        const ownerId = grantedOwners?.get(id);
        const resolve = (imageOwnerId: string) =>
          resolveIngredientProcessingUrl(
            {
              authorizedMediaUrls: this.authorizedMediaUrls,
              configService: this.configService,
            },
            imageOwnerId,
            id,
            'images',
          );
        return ownerId
          ? runWithTenantContext({ organizationId: ownerId }, () =>
              resolve(ownerId),
            )
          : resolve(organizationId);
      }),
    );
  }

  /**
   * Character references in a generation request: rejects one the active
   * brand can no longer use and returns the character to link the output to.
   */
  resolveCharacterLink(
    organizationId: string,
    brandId: string,
    referenceIds: string[],
    path: CharacterAdmissionPath = 'image',
  ): Promise<CharacterAdmission> {
    return this.personasService.resolveCharacterReferences({
      brandId,
      ingredientIds: referenceIds,
      organizationId,
      path,
    });
  }

  /**
   * Reads one source image for a generation. A granted character's avatar
   * lives in its owning organization, which differs from the request tenant;
   * only that read leaves tenant scope, and `resolveCharacterLink` already
   * proved the grant. Every other source stays inside the request tenant.
   */
  private findSourceImage(params: {
    availableAvatarIds: ReadonlySet<string>;
    brandId: string;
    grantedAvatarOwners: ReadonlyMap<string, string>;
    id: string;
    organizationId: string;
  }): Promise<IngredientDocument | null> {
    const { availableAvatarIds, brandId, grantedAvatarOwners, id } = params;
    const grantedOwnerId = grantedAvatarOwners.get(id);
    const lookup = () =>
      this.imagesService.findOne(
        {
          id,
          organizationId: grantedOwnerId ?? params.organizationId,
          ...(availableAvatarIds.has(id) ? {} : { brandId }),
          isDeleted: false,
          category: IngredientCategory.IMAGE,
        },
        [PopulatePatterns.metadataFull],
      );

    return grantedOwnerId
      ? crossOrgUnsafe(async () => await lookup())
      : lookup();
  }

  /** Read-only preflight: Auto can rank only fully admitted editing contracts. */
  async admitCompatibleImageEdits(
    sourceId: string,
    dto: EditImageDto,
    organizationId: string,
    brandId: string,
  ): Promise<ReadonlyMap<string, ImageEditingContext>> {
    const admitted = new Map<string, ImageEditingContext>();
    let incompatibility: BadRequestException | undefined;
    for (const model of IMAGE_EDIT_AUTO_MODEL_KEYS) {
      const flux = isFlux3ImageModel(model);
      // Native controls are meaningful user choices, never discarded for Auto.
      if (
        !flux &&
        (dto.resolution !== undefined || dto.aspectRatio !== undefined)
      )
        continue;
      const candidate = Object.assign(new EditImageDto(), dto, {
        model,
        // Source sizing is implicit in the native FLUX contract. Fixed sizes stay invalid.
        ...(flux && dto.size === 'source' ? { size: undefined } : {}),
      });
      try {
        admitted.set(
          model,
          await this.admitImageEdit(
            sourceId,
            candidate,
            organizationId,
            brandId,
          ),
        );
      } catch (error) {
        // Ownership, grants and infrastructure errors propagate; only contract
        // incompatibility removes a candidate. No documents or credits are touched.
        if (!(error instanceof BadRequestException)) throw error;
        incompatibility ??= error;
      }
    }
    if (admitted.size === 0) {
      throw (
        incompatibility ??
        new BadRequestException(
          'No editing model supports these sources and settings.',
        )
      );
    }
    return admitted;
  }

  async admitImageEdit(
    sourceId: string,
    dto: EditImageDto,
    organizationId: string,
    brandId: string,
  ): Promise<ImageEditingContext> {
    const sourceIds = [sourceId, ...(dto.references ?? [])];
    const flux = isFlux3ImageModel(dto.model ?? '');
    const mai = isMaiImageEditModel(dto.model ?? '');
    if (flux) this.assertFlux3Controls(dto);
    if (mai) assertMaiImageEditControls(dto);
    const size = dto.maskId ? 'source' : (dto.size ?? 'source');
    if (
      !dto.prompt?.trim() ||
      !isImageEditSize(dto.size ?? 'source') ||
      sourceIds.length > getImageEditMaxSources(dto.model) ||
      new Set(sourceIds).size !== sourceIds.length ||
      sourceIds.some((id) => !isEntityId(id)) ||
      (dto.maskId && !isEntityId(dto.maskId)) ||
      !Number.isInteger(dto.outputs ?? 1) ||
      (dto.outputs ?? 1) < 1 ||
      (dto.outputs ?? 1) > 8 ||
      (dto.seed !== undefined &&
        (!Number.isInteger(dto.seed) || dto.seed < 0 || dto.seed > 2147483647))
    ) {
      throw new BadRequestException(
        flux
          ? 'Provide an instruction, one to ten distinct source images, valid native settings and one output.'
          : mai
            ? 'Provide an instruction, one to five distinct source images and one output.'
            : 'Provide an instruction, one to five distinct source images, a valid size and one to eight outputs.',
      );
    }
    // A character the active brand can no longer use is refused before any
    // image is read, so no output or charge follows.
    const { availableAvatarIds, grantedAvatarOwners, personaId } =
      await this.resolveCharacterLink(
        organizationId,
        brandId,
        sourceIds,
        'image-edit',
      );
    const findReadyImage = async (id: string) => {
      // An admitted shared character's avatar belongs to its owning brand
      // (and possibly organization); every other source must belong to the
      // editing brand.
      const image = await this.findSourceImage({
        availableAvatarIds,
        brandId,
        grantedAvatarOwners,
        id,
        organizationId,
      });
      if (!image) throw new NotFoundException('Editing image');
      if (
        ![
          IngredientStatus.GENERATED,
          IngredientStatus.VALIDATED,
          IngredientStatus.UPLOADED,
        ].includes(image.status as IngredientStatus) ||
        !image.metadata ||
        typeof image.metadata.width !== 'number' ||
        typeof image.metadata.height !== 'number' ||
        !Number.isFinite(image.metadata.width) ||
        !Number.isFinite(image.metadata.height) ||
        image.metadata.width <= 0 ||
        image.metadata.height <= 0 ||
        !(image.s3Key || image.cdnUrl)
      ) {
        throw new BadRequestException(
          'Wait for the image to finish processing before editing it.',
        );
      }
      return {
        image,
        width: image.metadata.width,
        height: image.metadata.height,
      };
    };
    const images = await Promise.all(sourceIds.map(findReadyImage));
    if (flux) for (const { image } of images) this.assertFlux3Source(image);
    const primary = images[0];
    const sourceWidth = primary.width;
    const sourceHeight = primary.height;
    if (dto.maskId) {
      const mask = await findReadyImage(dto.maskId);
      if (mask.width !== sourceWidth || mask.height !== sourceHeight) {
        throw new BadRequestException(
          'The mask dimensions must match the source image.',
        );
      }
    }
    const { height, width } = resolveImageEditDimensions(
      dto.model ?? '',
      size,
      {
        height: sourceHeight,
        width: sourceWidth,
      },
    );
    return {
      personaId,
      sourceIds,
      sourceUrls: await this.resolveSourceImageUrls(
        organizationId,
        sourceIds,
        grantedAvatarOwners,
      ),
      ...(dto.maskId
        ? {
            maskUrl: (
              await this.resolveSourceImageUrls(organizationId, [dto.maskId])
            )[0],
          }
        : {}),
      size,
      width,
      height,
      recipe: buildImageEditRecipe(dto, sourceIds, size),
    };
  }

  assertFlux3Controls(dto: {
    outputs?: number;
    seed?: number;
    maskId?: string;
    size?: string;
    quality?: string;
    resolution?: string;
    aspectRatio?: string;
  }): void {
    if (
      (dto.outputs ?? 1) !== 1 ||
      dto.seed !== undefined ||
      dto.maskId !== undefined ||
      dto.size !== undefined ||
      dto.quality !== undefined ||
      !isFlux3Resolution(dto.resolution ?? '1k') ||
      !isFlux3AspectRatio(dto.aspectRatio ?? 'auto')
    )
      throw new BadRequestException(
        'FLUX.3 supports one output, native resolution and aspect ratio; masks, seeds and quality are unavailable.',
      );
  }

  private assertFlux3Source(image: IngredientDocument): void {
    const width = image.metadata?.width;
    const height = image.metadata?.height;
    const extension = String(image.metadata?.extension ?? '').toLowerCase();
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      !width ||
      !height ||
      width < 256 ||
      height < 256 ||
      width * height > 16000000 ||
      !['jpeg', 'jpg', 'png', 'gif', 'webp'].includes(extension)
    )
      throw new BadRequestException(
        'FLUX.3 sources must be JPEG, PNG, GIF or WebP, at least 256×256 pixels and at most 16 megapixels.',
      );
  }

  async resolveFlux3References(
    organizationId: string,
    brandId: string,
    sourceIds: string[],
  ): Promise<string[]> {
    if (
      sourceIds.length > 10 ||
      new Set(sourceIds).size !== sourceIds.length ||
      sourceIds.some((id) => !isEntityId(id))
    )
      throw new BadRequestException(
        'Choose at most ten distinct source images.',
      );
    // A shared character's reference image belongs to its owning brand; it is
    // usable here when the character is available to the active brand.
    const { availableAvatarIds, grantedAvatarOwners } =
      await this.resolveCharacterLink(
        organizationId,
        brandId,
        sourceIds,
        'image',
      );
    for (const id of sourceIds) {
      // A granted character's reference image belongs to its owner.
      const image = await this.findSourceImage({
        availableAvatarIds,
        brandId,
        grantedAvatarOwners,
        id,
        organizationId,
      });
      if (!image) throw new NotFoundException('Reference image');
      if (
        ![
          IngredientStatus.GENERATED,
          IngredientStatus.UPLOADED,
          IngredientStatus.VALIDATED,
        ].includes(image.status as IngredientStatus) ||
        !(image.s3Key || image.cdnUrl)
      )
        throw new BadRequestException(
          'Wait for the reference image to finish processing.',
        );
      this.assertFlux3Source(image);
    }
    return this.resolveSourceImageUrls(
      organizationId,
      sourceIds,
      grantedAvatarOwners,
    );
  }

  /**
   * Brief compilers write reference ids into the provider dispatch; providers
   * need URLs. Ids that do not resolve for this organization (foreign,
   * deleted, or missing) are dropped so they never reach the provider.
   */
  async resolveDispatchReferences(
    compiled: {
      brief?: { references: readonly { assetId: string }[] };
      dispatch?: Record<string, unknown>;
    },
    organizationId: string,
    grantedOwners?: ReadonlyMap<string, string>,
  ): Promise<Record<string, unknown> | undefined> {
    if (!compiled.dispatch) {
      return undefined;
    }

    const urlByReferenceId = new Map<string, string>();
    const unresolvedReferenceIds = new Set<string>();
    const referenceIds = new Set(
      compiled.brief?.references.map((reference) => reference.assetId),
    );
    for (const referenceId of referenceIds) {
      const [url] = await this.resolveReferenceImageUrls(
        organizationId,
        [referenceId],
        grantedOwners,
      );
      if (url) {
        urlByReferenceId.set(referenceId, url);
      } else {
        unresolvedReferenceIds.add(referenceId);
      }
    }

    return replaceDispatchReferenceIds(
      compiled.dispatch,
      urlByReferenceId,
      unresolvedReferenceIds,
    );
  }

  resolveReferenceImageUrls(
    organizationId: string,
    referenceIds: string[],
    grantedOwners?: ReadonlyMap<string, string>,
  ): Promise<string[]> {
    return buildReferenceImageUrls({
      grantedOwners,
      assetsService: this.assetsService,
      authorizedMediaUrls: this.authorizedMediaUrls,
      configService: this.configService,
      ingredientsService: this.ingredientsService,
      loggerService: this.loggerService,
      organizationId,
      referenceIds,
    });
  }

  /**
   * The accepted output a retried source action returns. A claim without a
   * usable output stays fenced: elapsed time cannot authorize another paid
   * submission, only a confirmed failure or a request that never reached a
   * provider reopens it.
   */
  async findReusableIngredient(
    sourceActionId: string | undefined,
    organizationId: string,
  ): Promise<IngredientDocument | null> {
    if (!sourceActionId) {
      return null;
    }
    const replay = await this.dispatchClaims.findReplay(
      organizationId,
      sourceActionId,
    );
    if (!replay) {
      return null;
    }
    const accepted = await this.imagesService.findOne(
      {
        category: IngredientCategory.IMAGE,
        id: { in: replay.ingredientIds },
        isDeleted: false,
        organizationId,
        status: {
          in: [
            IngredientStatus.PROCESSING,
            IngredientStatus.GENERATED,
            IngredientStatus.VALIDATED,
          ],
        },
      },
      IMAGE_POPULATE,
    );
    if (!accepted) {
      throw new ImageGenerationAlreadyClaimedError();
    }
    return accepted;
  }

  /**
   * Takes durable ownership of the source action before any hold or provider
   * work. A losing request keeps the winner's credit hold open.
   */
  async claimDispatch(context: ImageGenerationContext): Promise<void> {
    if (await this.dispatchClaims.claim(context)) return;
    this.deferPoolRelease(context.request);
    throw new ImageGenerationAlreadyClaimedError();
  }

  /** A request answered by an earlier submission must not close that submission's hold. */
  deferPoolRelease(request: Request): void {
    const { creditsConfig } =
      request as unknown as GenerationCreditReservationRequest;
    if (creditsConfig) creditsConfig.isPoolReleaseDeferred = true;
  }

  assertApprovedQuote(
    dto: CreateImageDto,
    model: string,
    organizationId: string,
    request: Request,
  ): Promise<void> {
    return this.creditsService.assertApprovedQuote(
      dto,
      model,
      organizationId,
      request,
    );
  }

  async ensureCredits(
    dto: CreateImageDto,
    model: string,
    organizationId: string,
    request: Request,
    onCreditsPrepared?: () => Promise<void>,
    providerInput?: Record<string, unknown>,
    kleinGrants?: ImageGenerationContext['kleinGrants'],
  ): Promise<void> {
    await this.creditsService.ensureDeferredCredits(
      dto,
      model,
      organizationId,
      request,
      providerInput,
      kleinGrants,
    );
    await onCreditsPrepared?.();
  }
}
