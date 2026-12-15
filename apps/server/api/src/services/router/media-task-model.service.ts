import { PersonalDefaultModelService } from '@api/collections/models/services/personal-default-model.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { scopedWhere } from '@api/index';
import { RouterService } from '@api/services/router/router.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ModelCategory } from '@genfeedai/contracts';
import { resolveDefaultImageEditModel } from '@genfeedai/contracts/constants';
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
  organizationId?: string | null;
  /**
   * Whose own default wins over the brand's. Left out for scheduled and shared
   * work, which follows the brand.
   */
  userId?: string | null;
}

interface MediaModelRequest {
  readonly autoSelectModel?: boolean;
  readonly model?: string;
}

type ImageEditRequest = MediaModelRequest &
  Readonly<Parameters<typeof resolveDefaultImageEditModel>[1]>;

type MediaModelUser = Pick<MediaTaskModelScope, 'organizationId' | 'userId'> & {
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

const DEFAULT_FIELDS = {
  defaultImageEditModel: true,
  defaultImageModel: true,
  defaultImageToVideoModel: true,
  defaultMusicModel: true,
  defaultVideoModel: true,
  defaultVoiceModel: true,
} as const;

/**
 * The model saved for a media task: the member's own, then the brand's, then
 * the organization's (#13313). Quotes and dispatch both read it here, so the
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
  ) {}

  /**
   * Only the member's own default. For entry points a member calls directly,
   * ahead of services that shared and scheduled work also runs through.
   */
  async personalDefault(
    task: MediaTask,
    { eligibleModelKeys, organizationId, userId }: MediaTaskModelScope,
  ): Promise<string | undefined> {
    const personal = await this.personalDefaultModel.find(
      MEDIA_TASKS[task].field,
      { organizationId, userId },
    );
    return personal && organizationId
      ? this.firstUsable(task, [personal], organizationId, eligibleModelKeys)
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
      organizationId: user.organizationId,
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
    { brandId, eligibleModelKeys, organizationId, userId }: MediaTaskModelScope,
  ): Promise<string | undefined> {
    if (!organizationId) return undefined;
    const { field } = MEDIA_TASKS[task];
    const [personal, brand, organization] = await Promise.all([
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
      personal,
      brand?.[field],
      organization?.[field],
    ].flatMap((key) => key?.trim() || []);
    return candidates.length > 0
      ? this.firstUsable(task, candidates, organizationId, eligibleModelKeys)
      : undefined;
  }

  private async firstUsable(
    task: MediaTask,
    candidates: string[],
    organizationId: string,
    eligibleModelKeys?: readonly string[],
  ): Promise<string | undefined> {
    try {
      const resolution = await this.routerService.resolveModelKey({
        candidates,
        category: MEDIA_TASKS[task].category,
        ...(eligibleModelKeys
          ? { eligibleModelKeys: [...eligibleModelKeys] }
          : {}),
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
