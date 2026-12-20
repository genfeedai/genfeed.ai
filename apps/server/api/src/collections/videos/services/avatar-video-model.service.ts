import { ModelRegistrationService } from '@api/collections/models/services/model-registration.service';
import type {
  AvatarModelSelection,
  AvatarVideoGenerationParams,
} from '@api/collections/videos/services/avatar-video-generation.types';
import { ConversationModelChoiceService } from '@api/services/router/conversation-model-choice.service';
import { RouterService } from '@api/services/router/router.service';
import { ModelCategory } from '@genfeedai/contracts';
import {
  getEligibleHeyGenAvatarModelKeys,
  getHeyGenAvatarEngine,
  HEYGEN_AVATAR_6_DEFAULT_RESOLUTION,
  HEYGEN_PHOTO_MODEL_KEYS,
  isHeyGenAvatar6Engine,
  MODEL_KEYS,
} from '@genfeedai/contracts/constants';
import type { HeyGenAvatarRef } from '@genfeedai/contracts/interfaces';
import { isAutoStudioModelKey } from '@genfeedai/pricing';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

/**
 * Chooses the avatar engine row for a render. A trained look routes among the
 * engines it can render (Auto) or takes an explicit engine it supports. Photos
 * default to the flat Avatar IV rate unless an Avatar 6 engine is selected. A
 * request that names no engine takes the one picked in its conversation, when
 * the look can render it.
 */
@Traced()
@Injectable()
export class AvatarVideoModelService {
  constructor(
    private readonly routerService: RouterService,
    private readonly modelRegistration: ModelRegistrationService,
    private readonly conversationModelChoice: ConversationModelChoiceService,
  ) {}

  async resolve(
    params: Pick<
      AvatarVideoGenerationParams,
      | 'autoSelectModel'
      | 'model'
      | 'motion'
      | 'prioritize'
      | 'resolution'
      | 'text'
    >,
    avatarRef: HeyGenAvatarRef | undefined,
    organizationId: string,
    threadId?: string,
  ): Promise<AvatarModelSelection> {
    const requested =
      params.autoSelectModel ||
      isAutoStudioModelKey(params.model) ||
      // The legacy flat key is not an engine choice; treat it as Auto.
      params.model === MODEL_KEYS.HEYGEN_AVATAR
        ? undefined
        : params.model;

    const resolution = params.resolution ?? HEYGEN_AVATAR_6_DEFAULT_RESOLUTION;
    // 2K output and motion controls exist only on the Avatar 6 engines.
    const avatar6Feature =
      resolution !== HEYGEN_AVATAR_6_DEFAULT_RESOLUTION
        ? '2K output'
        : params.motion?.prompt || params.motion?.expressiveness
          ? 'motion controls'
          : undefined;

    const eligibleModelKeys = (
      avatarRef
        ? getEligibleHeyGenAvatarModelKeys(avatarRef)
        : HEYGEN_PHOTO_MODEL_KEYS
    ).filter(
      (key) =>
        !avatar6Feature || isHeyGenAvatar6Engine(getHeyGenAvatarEngine(key)),
    );
    const explicit =
      requested ??
      (params.model || params.autoSelectModel
        ? undefined
        : await this.conversationModelChoice.find('avatar', {
            eligibleModelKeys,
            organizationId,
            threadId,
          }));

    if (!avatarRef && (!explicit || explicit === MODEL_KEYS.HEYGEN_AVATAR_IV)) {
      if (avatar6Feature)
        throw new BadRequestException(
          `Select Avatar 6 or Avatar 6 Turbo for ${avatar6Feature} on a photo.`,
        );
      return { modelKey: MODEL_KEYS.HEYGEN_AVATAR };
    }

    if (avatar6Feature && eligibleModelKeys.length === 0)
      throw new BadRequestException(
        `This look does not support Avatar 6, which is required for ${avatar6Feature}.`,
      );
    if (eligibleModelKeys.length === 0)
      throw new BadRequestException(
        'This look supports no HeyGen avatar engine Genfeed can price.',
      );

    let modelKey: string;
    if (explicit) {
      if (!eligibleModelKeys.includes(explicit))
        throw new BadRequestException(
          avatar6Feature
            ? `Avatar 6 or Avatar 6 Turbo, on a look that supports it, is required for ${avatar6Feature}.`
            : explicit === MODEL_KEYS.HEYGEN_AVATAR_V
              ? 'Avatar V needs a digital-twin look that supports the Avatar V engine.'
              : `${explicit} is not available for this avatar look.`,
        );
      modelKey = String(
        (
          await this.modelRegistration.validateModelForOrg(
            explicit,
            organizationId,
          )
        ).key,
      );
    } else {
      modelKey = (
        await this.routerService.selectModel({
          category: ModelCategory.AVATAR,
          eligibleModelKeys,
          organizationId,
          prioritize: params.prioritize ?? 'balanced',
          prompt: params.text || 'Avatar video',
        })
      ).selectedModel;
    }

    const engine = getHeyGenAvatarEngine(modelKey);
    if (!engine || !eligibleModelKeys.includes(modelKey))
      throw new BadRequestException(
        'The selected avatar engine is unavailable for this look.',
      );
    return {
      avatarType: avatarRef?.avatarType ?? undefined,
      engine,
      modelKey,
      ...(isHeyGenAvatar6Engine(engine) ? { resolution } : {}),
    };
  }
}
