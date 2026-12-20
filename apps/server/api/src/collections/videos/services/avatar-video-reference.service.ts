import type { IngredientDocument } from '@api/collections/ingredients/schemas/ingredient.schema';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { PersonasService } from '@api/collections/personas/services/personas.service';
import type {
  AvatarVideoGenerationContext,
  AvatarVideoGenerationParams,
  ResolvedIdentity,
} from '@api/collections/videos/services/avatar-video-generation.types';
import { brandRestrictionWhere } from '@api/helpers/utils/auth/api-key-brand-restriction.util';
import {
  readSpeechWordTimings,
  SPEECH_WORD_TIMINGS_KEY,
} from '@api/services/integrations/elevenlabs/elevenlabs-word-timings.util';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { IngredientCategory, IngredientStatus } from '@genfeedai/contracts';
import { readRecord } from '@genfeedai/utils/data/extract.util';
import { ConfigService } from '@libs/config/config.service';
import { readIngredientMediaUrl } from '@libs/media/media-url.util';
import { Traced } from '@libs/tracing/traced';
import { HttpException, HttpStatus, Injectable } from '@nestjs/common';

/** Resolves the scoped stored image or provider avatar used for execution. */
@Traced()
@Injectable()
export class AvatarVideoReferenceService {
  constructor(
    private readonly configService: ConfigService,
    private readonly ingredientsService: IngredientsService,
    private readonly mediaIssuer: AuthorizedMediaUrlService,
    private readonly personasService: PersonasService,
  ) {}

  /** The character the photo belongs to; refuses one the brand lost. */
  async admitCharacter(
    photoIngredientId: string | undefined,
    brandId: string,
    organizationId: string,
  ): Promise<string | null> {
    const { personaId } = await this.personasService.resolveCharacterReferences(
      {
        brandId,
        ingredientIds: photoIngredientId ? [photoIngredientId] : [],
        organizationId,
        path: 'avatar-video',
      },
    );
    return personaId;
  }

  async resolvePhotoUrl(
    params: AvatarVideoGenerationParams,
    context: AvatarVideoGenerationContext,
    resolvedPhotoIngredientId?: string,
    resolvedPhotoUrl?: string,
  ): Promise<string> {
    if (params.photoIngredientId && resolvedPhotoUrl) {
      throw new HttpException(
        'Choose only one portrait source.',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (
      resolvedPhotoUrl &&
      !(
        this.configService.isAuthorizedMediaDeliveryEnabled &&
        resolvedPhotoIngredientId
      )
    ) {
      return resolvedPhotoUrl;
    }

    if (resolvedPhotoIngredientId) {
      const avatarIngredient =
        await this.ingredientsService.findAvatarImageById(
          resolvedPhotoIngredientId,
          context.organizationId,
        );

      // Only a per-render selection can opt into ordinary Library images.
      // Saved defaults still require an admitted avatar.
      const photo =
        avatarIngredient ??
        (context.brandId &&
        params.photoIngredientId === resolvedPhotoIngredientId
          ? await this.ingredientsService.findOne({
              id: resolvedPhotoIngredientId,
              organizationId: context.organizationId,
              brandId: context.brandId,
              category: IngredientCategory.IMAGE,
              isDeleted: false,
            })
          : null);
      if (
        !photo ||
        (params.photoIngredientId === resolvedPhotoIngredientId &&
          !(await this.isPhotoInBrandLimit(photo, context))) ||
        (!avatarIngredient &&
          ![
            IngredientStatus.UPLOADED,
            IngredientStatus.GENERATED,
            IngredientStatus.VALIDATED,
          ].includes(photo.status as IngredientStatus))
      ) {
        throw new HttpException(
          {
            detail:
              'Choose an available avatar or a completed Library image for this brand.',
            title: 'Validation failed',
          },
          HttpStatus.BAD_REQUEST,
        );
      }

      const avatarUrl = this.configService.isAuthorizedMediaDeliveryEnabled
        ? (
            await this.mediaIssuer.issueServerPublish(context.organizationId, [
              photo.id,
            ])
          ).get(photo.id)
        : readIngredientMediaUrl(photo);
      if (avatarUrl) {
        return avatarUrl;
      }

      if (
        !avatarIngredient ||
        this.configService.isAuthorizedMediaDeliveryEnabled
      ) {
        throw new HttpException(
          'Avatar media is unavailable',
          HttpStatus.BAD_REQUEST,
        );
      }
      return `${this.configService.ingredientsEndpoint}/avatars/${photo.id}`;
    }

    throw new HttpException(
      'Choose an image or a trained HeyGen look.',
      HttpStatus.BAD_REQUEST,
    );
  }

  /**
   * A key limited to some brands may pick a photo from those brands, or one of
   * a character shared with the brand it renders for.
   */
  private async isPhotoInBrandLimit(
    photo: Pick<IngredientDocument, 'brandId' | 'id'>,
    context: AvatarVideoGenerationContext,
  ): Promise<boolean> {
    if (
      !context.allowedBrandIds ||
      (photo.brandId && context.allowedBrandIds.includes(photo.brandId))
    ) {
      return true;
    }
    if (!context.brandId) return false;
    const personaId = await this.admitCharacter(
      photo.id,
      context.brandId,
      context.organizationId,
    );
    return personaId !== null;
  }

  /** The saved narration's playable URL, with its word times when known. */
  async resolveAudioIngredient(
    ingredientId: string,
    context: AvatarVideoGenerationContext,
  ): Promise<Pick<ResolvedIdentity, 'audioUrl' | 'wordTimings'>> {
    const { organizationId } = context;
    const ingredient = await this.ingredientsService.findOne({
      id: ingredientId,
      organizationId,
      isDeleted: false,
      ...brandRestrictionWhere(context),
    });
    if (
      !ingredient ||
      ![
        IngredientCategory.AUDIO,
        IngredientCategory.VOICE,
        IngredientCategory.MUSIC,
      ].includes(ingredient.category as IngredientCategory) ||
      ![
        IngredientStatus.GENERATED,
        IngredientStatus.VALIDATED,
        IngredientStatus.UPLOADED,
      ].includes(ingredient.status as IngredientStatus)
    )
      throw new HttpException(
        'Choose a playable audio asset from this organization.',
        HttpStatus.BAD_REQUEST,
      );
    const url = this.configService.isAuthorizedMediaDeliveryEnabled
      ? (
          await this.mediaIssuer.issueServerPublish(organizationId, [
            ingredient.id,
          ])
        ).get(ingredient.id)
      : readIngredientMediaUrl(ingredient);
    if (!url)
      throw new HttpException(
        'The selected narration has no playable audio.',
        HttpStatus.BAD_REQUEST,
      );
    return {
      audioUrl: url,
      wordTimings: readSpeechWordTimings(
        readRecord(ingredient.providerData)[SPEECH_WORD_TIMINGS_KEY],
      ),
    };
  }
}
