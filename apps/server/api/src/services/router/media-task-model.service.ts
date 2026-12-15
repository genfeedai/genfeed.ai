import { NotFoundException } from '@api/exceptions/not-found.exception';
import { scopedWhere } from '@api/index';
import { RouterService } from '@api/services/router/router.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ModelCategory } from '@genfeedai/contracts';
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
}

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
 * The model saved for a media task: the brand's, then the organization's
 * (#13313). Quotes and dispatch both read it here, so the quoted model is the
 * one that runs. Callers apply it only when the request names no model and
 * does not ask for Auto, and keep their own fallback when nothing is saved.
 */
@Traced()
@Injectable()
export class MediaTaskModelService {
  constructor(
    private readonly routerService: RouterService,
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {}

  async savedDefault(
    task: MediaTask,
    { brandId, eligibleModelKeys, organizationId }: MediaTaskModelScope,
  ): Promise<string | undefined> {
    if (!organizationId) return undefined;
    const { category, field } = MEDIA_TASKS[task];
    const [brand, organization] = await Promise.all([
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
    const candidates = [brand?.[field], organization?.[field]].flatMap(
      (key) => key?.trim() || [],
    );
    if (candidates.length === 0) return undefined;

    try {
      const resolution = await this.routerService.resolveModelKey({
        candidates,
        category,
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
