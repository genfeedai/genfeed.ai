import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { Traced } from '@libs/tracing/traced';
import { ForbiddenException, Injectable } from '@nestjs/common';

/** What an organization can switch off for all its members and automations. */
export type GenerationKind = 'article' | 'image' | 'music' | 'video';

const KIND_LABELS = {
  article: 'Article',
  image: 'Image',
  music: 'Music',
  video: 'Video',
} as const satisfies Record<GenerationKind, string>;

/** An organization with no settings row yet has what a new one starts with. */
const KINDS_ON_WITHOUT_SETTINGS: ReadonlySet<GenerationKind> = new Set([
  'image',
  'music',
  'video',
]);

export class GenerationKindOffException extends ForbiddenException {
  constructor(readonly kind: GenerationKind) {
    super(
      `${KIND_LABELS[kind]} generation is turned off for this organization. An owner or admin can turn it on in Settings.`,
    );
  }
}

/**
 * The organization's generation switches. Every path that sends new image,
 * video, music or article work to a provider asks here first, before it
 * charges or submits. Polls, webhooks and finalization never ask, so work a
 * provider already accepted always finishes.
 */
@Traced()
@Injectable()
export class GenerationKindAccessService {
  constructor(private readonly prisma: PrismaService) {}

  /** Refuses the first of `kinds` that the organization switched off. */
  async assertGenerationKindAllowed(
    organizationId: string,
    ...kinds: GenerationKind[]
  ): Promise<void> {
    if (kinds.length === 0) return;
    const settings = await this.prisma.organizationSetting.findUnique({
      select: {
        isGenerateArticlesEnabled: true,
        isGenerateImagesEnabled: true,
        isGenerateMusicEnabled: true,
        isGenerateVideosEnabled: true,
      },
      where: { organizationId },
    });
    const isOn: Record<GenerationKind, boolean> | null = settings && {
      article: settings.isGenerateArticlesEnabled,
      image: settings.isGenerateImagesEnabled,
      music: settings.isGenerateMusicEnabled,
      video: settings.isGenerateVideosEnabled,
    };
    const refused = kinds.find((kind) =>
      isOn ? !isOn[kind] : !KINDS_ON_WITHOUT_SETTINGS.has(kind),
    );
    if (refused) throw new GenerationKindOffException(refused);
  }
}
