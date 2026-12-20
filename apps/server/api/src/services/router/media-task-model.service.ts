import { PersonalDefaultModelService } from '@api/collections/models/services/personal-default-model.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { scopedWhere } from '@api/index';
import { ConversationModelChoiceService } from '@api/services/router/conversation-model-choice.service';
import { RouterService } from '@api/services/router/router.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ModelCategory } from '@genfeedai/contracts';
import {
  type GenerationChoiceType,
  resolveDefaultImageEditModel,
} from '@genfeedai/contracts/constants';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

export type MediaTask =
  | 'image'
  | 'image-edit'
  | 'image-to-video'
  | 'music'
  | 'video'
  | 'voice';

export interface MediaTaskModelScope {
  brandId?: string | null;
  /** Models that can run this request. A saved default outside them is passed over. */
  eligibleModelKeys?: readonly string[];
  /** The request starts from an image. Implied for image-to-video. */
  hasImageInput?: boolean;
  organizationId?: string | null;
  /** The conversation the request belongs to. What was picked there wins. */
  threadId?: string | null;
  /**
   * Whose own default wins over the brand's. Left out for scheduled and shared
   * work, which follows the brand.
   */
  userId?: string | null;
}

interface MediaModelRequest {
  readonly autoSelectModel?: boolean;
  readonly model?: string;
  readonly references?: readonly string[];
}

type ImageEditRequest = MediaModelRequest &
  Readonly<Parameters<typeof resolveDefaultImageEditModel>[1]>;

type MediaModelUser = Pick<
  MediaTaskModelScope,
  'organizationId' | 'threadId' | 'userId'
> & {
  id?: string;
};

const MEDIA_TASKS = {
  image: { category: ModelCategory.IMAGE, field: 'defaultImageModel' },
  'image-edit': {
    category: ModelCategory.IMAGE_EDIT,
    field: 'defaultImageEditModel',
  },
  'image-to-video': {
    category: ModelCategory.VIDEO,
    field: 'defaultImageToVideoModel',
  },
  music: { category: ModelCategory.MUSIC, field: 'defaultMusicModel' },
  video: { category: ModelCategory.VIDEO, field: 'defaultVideoModel' },
  voice: { category: ModelCategory.VOICE, field: 'defaultVoiceModel' },
} as const satisfies Record<
  MediaTask,
  { category: ModelCategory; field: string }
>;

/** Tasks a conversation has no pick for keep their saved default. */
const CONVERSATION_CHOICE_TYPES: Partial<
  Record<MediaTask, GenerationChoiceType>
> = {
  image: 'image',
  'image-to-video': 'video',
  video: 'video',
  voice: 'voice',
};

function startsFromImage(task: MediaTask, hasImageInput = false): boolean {
  return hasImageInput || task === 'image-to-video';
}

const DEFAULT_FIELDS = {
  defaultImageEditModel: true,
  defaultImageModel: true,
  defaultImageToVideoModel: true,
  defaultMusicModel: true,
  defaultVideoModel: true,
  defaultVoiceModel: true,
} as const;

/**
 * The model saved for a media task: the one picked in the conversation
 * (#13925), then the member's own, then the brand's, then the organization's
 * (#13313). Quotes and dispatch both read it here, so the
 * quoted model is the one that runs. Callers apply it only when the request
 * names no model and does not ask for Auto, and keep their own fallback when
 * nothing is saved.
 */
@Traced()
@Injectable()
export class MediaTaskModelService {
  constructor(
    private readonly routerService: RouterService,
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
    private readonly personalDefaultModel: PersonalDefaultModelService,
    private readonly conversationModelChoice: ConversationModelChoiceService,
  ) {}

  /**
   * Only the conversation's pick and the member's own default. For entry points
   * a member calls directly, ahead of services that shared and scheduled work
   * also runs through.
   */
  async personalDefault(
    task: MediaTask,
    scope: MediaTaskModelScope,
  ): Promise<string | undefined> {
    const { organizationId, userId } = scope;
    const [picked, personal] = await Promise.all([
      this.conversationPick(task, scope),
      this.personalDefaultModel.find(MEDIA_TASKS[task].field, {
        organizationId,
        userId,
      }),
    ]);
    const candidates = [picked, personal].flatMap((key) => key ?? []);
    return organizationId && candidates.length > 0
      ? this.firstUsable(task, candidates, { ...scope, organizationId })
      : undefined;
  }

  /** The request with the member's own default filled in when it names no model. */
  async withPersonalDefault<T extends object>(
    task: Exclude<MediaTask, 'image-edit'>,
    user: MediaModelUser,
    request: T & MediaModelRequest,
    eligibleModelKeys?: readonly string[],
  ): Promise<T> {
    if (request.model || request.autoSelectModel) return request;
    const model = await this.personalDefault(task, {
      eligibleModelKeys,
      hasImageInput: Boolean(request.references?.length),
      organizationId: user.organizationId,
      threadId: user.threadId,
      userId: user.userId ?? user.id,
    });
    return model ? { ...request, model } : request;
  }

  /** As above for an edit, whose controls decide which variant of a model runs. */
  async withPersonalEditDefault<T extends ImageEditRequest>(
    user: MediaModelUser,
    request: T,
  ): Promise<T> {
    if (request.model || request.autoSelectModel) return request;
    const model = await this.personalDefault('image-edit', {
      organizationId: user.organizationId,
      userId: user.userId ?? user.id,
    });
    return model
      ? { ...request, model: resolveDefaultImageEditModel(model, request) }
      : request;
  }

  async savedDefault(
    task: MediaTask,
    scope: MediaTaskModelScope,
  ): Promise<string | undefined> {
    const { brandId, organizationId, userId } = scope;
    if (!organizationId) return undefined;
    const { field } = MEDIA_TASKS[task];
    const [picked, personal, brand, organization] = await Promise.all([
      this.conversationPick(task, scope),
      this.personalDefaultModel.find(field, { organizationId, userId }),
      brandId
        ? this.prisma.brand.findFirst({
            select: DEFAULT_FIELDS,
            where: scopedWhere(organizationId, { id: brandId }),
          })
        : null,
      this.prisma.organizationSetting.findFirst({
        select: DEFAULT_FIELDS,
        where: { organizationId },
      }),
    ]);
    const candidates = [
      picked,
      personal,
      brand?.[field],
      organization?.[field],
    ].flatMap((key) => key?.trim() || []);
    return candidates.length > 0
      ? this.firstUsable(task, candidates, { ...scope, organizationId })
      : undefined;
  }

  private conversationPick(
    task: MediaTask,
    {
      eligibleModelKeys,
      hasImageInput,
      organizationId,
      threadId,
    }: MediaTaskModelScope,
  ): Promise<string | undefined> | undefined {
    const type = CONVERSATION_CHOICE_TYPES[task];
    return type
      ? this.conversationModelChoice.find(type, {
          eligibleModelKeys,
          hasImageInput: startsFromImage(task, hasImageInput),
          organizationId,
          threadId,
        })
      : undefined;
  }

  private async firstUsable(
    task: MediaTask,
    candidates: string[],
    {
      eligibleModelKeys,
      hasImageInput,
      organizationId,
    }: MediaTaskModelScope & { organizationId: string },
  ): Promise<string | undefined> {
    try {
      const resolution = await this.routerService.resolveModelKey({
        candidates,
        category: MEDIA_TASKS[task].category,
        ...(eligibleModelKeys
          ? { eligibleModelKeys: [...eligibleModelKeys] }
          : {}),
        hasImageInput: startsFromImage(task, hasImageInput),
        organizationId,
      });
      if (resolution.source === 'candidate') return resolution.key;
    } catch (error: unknown) {
      // Nothing usable in the category: the caller's own fallback reports it.
      if (!(error instanceof NotFoundException)) throw error;
    }
    this.logger.warn(`No saved ${task} default can run this request`, {
      candidates,
      organizationId,
    });
    return undefined;
  }
}
