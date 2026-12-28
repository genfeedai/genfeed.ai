import { type IngredientDocument } from '@api/collections/ingredients/schemas/ingredient.schema';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { type PersonaDocument } from '@api/collections/personas/schemas/persona.schema';
import { PersonasService } from '@api/collections/personas/services/personas.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { resolveOptionalProvider } from '@api/helpers/utils/module-ref/resolve-optional-provider.util';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { HarnessGenerationService } from '@api/services/harness/harness-generation.service';
import { FalService } from '@api/services/integrations/fal/services/fal.service';
import { InstagramService } from '@api/services/integrations/instagram/services/instagram.service';
import { OpenRouterService } from '@api/services/integrations/openrouter/services/openrouter.service';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { TwitterService } from '@api/services/integrations/twitter/services/twitter.service';
import { runFalWithReplicateBackup } from '@api/services/media-generation/replicate-backup';
import { TextTaskModelService } from '@api/services/text-task-model/text-task-model.service';
import { GenerationKindAccessService } from '@api/shared/services/generation-kind-access/generation-kind-access.service';
import { requireRelationId } from '@api/shared/utils/relation-id/relation-id.util';
import {
  CredentialPlatform,
  FileInputType,
  FleetReviewStatus,
  IngredientOrigin,
  IngredientStatus,
  LoraStatus,
} from '@genfeedai/contracts';
import { describeChannelHashtagRule } from '@genfeedai/contracts/api-types/contracts/channel-hashtags.contract';
import { FAL_FLUX_LORA_ENDPOINT } from '@genfeedai/contracts/constants';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import {
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';

const AI_INFLUENCER_PREFIX_PATTERN = /^ai-influencer/;

/** Supported social platforms for AI influencer posts */
export type AiInfluencerPlatform = 'instagram' | 'twitter';

type AiInfluencerPublishStatus = 'published' | 'queued' | 'failed';

/** Result of publishing to a single platform */
export interface PlatformPublishResult {
  platform: AiInfluencerPlatform;
  success: boolean;
  status: AiInfluencerPublishStatus;
  externalId?: string;
  error?: string;
}

/** Full result of generating and publishing a daily post */
export interface GeneratePostResult {
  personaSlug: string;
  ingredientId: string;
  caption: string;
  imageUrl: string;
  publishResults: PlatformPublishResult[];
}

/** Configuration for image generation */
export interface ImageGenerationConfig {
  prompt: string;
  loraPath?: string;
  width: number;
  height: number;
}

const SUPPORTED_PLATFORMS: readonly AiInfluencerPlatform[] = [
  'instagram',
  'twitter',
] as const;

const DEFAULT_IMAGE_WIDTH = 1024;
const DEFAULT_IMAGE_HEIGHT = 1024;
const MAX_CAPTION_LENGTH = 2200; // Instagram caption limit
const CAPTION_TEMPERATURE = 0.8;

@Traced()
@Injectable()
export class AiInfluencerService {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly generationKinds: GenerationKindAccessService,
    private readonly personasService: PersonasService,
    private readonly ingredientsService: IngredientsService,
    private readonly falService: FalService,
    private readonly replicateService: ReplicateService,
    private readonly openRouterService: OpenRouterService,
    private readonly instagramService: InstagramService,
    private readonly twitterService: TwitterService,
    private readonly filesClientService: FilesClientService,
    private readonly loggerService: LoggerService,
    private readonly textTaskModel: TextTaskModelService,
    @Optional()
    private readonly harnessGenerationService?: HarnessGenerationService,
    @Optional()
    private readonly moduleRef?: ModuleRef,
  ) {}

  /**
   * The persona's brand rules for a caption. The autopilot publishes without
   * review, so a brand whose rules cannot be read stops the caption instead of
   * posting in the default style. A persona with no brand has no rules to
   * apply and keeps its own voice.
   */
  private async resolveBrandRules(
    persona: PersonaDocument,
    topics: string[],
  ): Promise<string | undefined> {
    const personaRecord = persona as Record<string, unknown>;
    const brandId = this.readString(personaRecord.brandId);
    const organizationId = this.readString(personaRecord.organizationId);
    if (!brandId || !organizationId) {
      return undefined;
    }
    const harness =
      this.harnessGenerationService ??
      resolveOptionalProvider(this.moduleRef, HarnessGenerationService);
    if (!harness) {
      return undefined;
    }
    const brief = await harness.resolveTextBrief({
      brandId,
      contentType: 'post',
      includeContentMemory: true,
      objective: 'engagement',
      organizationId,
      platform: 'instagram',
      topic: topics.join(', ').slice(0, 200) || undefined,
      userId: this.readString(personaRecord.userId),
    });
    const rules = harness.formatBrief(brief).trim();
    if (!rules || brief?.receipts?.fallback === 'default_packs') {
      throw new ServiceUnavailableException(
        'The brand rules for this persona could not be read, so no caption was written. Nothing was posted.',
      );
    }
    return rules;
  }

  private readObjectRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object'
      ? (value as Record<string, unknown>)
      : null;
  }

  private readString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim().length > 0
      ? value
      : undefined;
  }

  private readStringArray(value: unknown): string[] | undefined {
    if (!Array.isArray(value)) {
      return undefined;
    }

    const entries = value.filter(
      (entry): entry is string => typeof entry === 'string' && entry.length > 0,
    );

    return entries.length > 0 ? entries : undefined;
  }

  private readRequiredPersonaId(
    persona: PersonaDocument,
    field: 'brandId' | 'organizationId' | 'userId',
  ): string {
    const personaRecord = persona as Record<string, unknown>;
    const value = this.readString(personaRecord[field]);

    if (!value) {
      throw new Error(`Persona ${field} is missing`);
    }

    return value;
  }

  private readPersonaStrategy(persona: PersonaDocument): {
    platforms?: string[];
    tone?: string;
    topics?: string[];
  } {
    const personaRecord = persona as Record<string, unknown>;
    const strategy = this.readObjectRecord(personaRecord.contentStrategy);

    return {
      platforms: this.readStringArray(strategy?.platforms),
      tone: this.readString(strategy?.tone),
      topics: this.readStringArray(strategy?.topics),
    };
  }

  private hasReadyLora(persona: PersonaDocument): boolean {
    const personaRecord = persona as Record<string, unknown>;
    const status = this.readString(personaRecord.loraStatus);

    return status === LoraStatus.READY || status === 'trained';
  }

  async discoverAutopilotPersonas(
    organizationId: string,
  ): Promise<PersonaDocument[]> {
    const personas = await this.personasService.findAll(
      {
        where: {
          isAutopilotEnabled: true,
          isFleetCharacter: true,
          isDeleted: false,
          organizationId,
        },
      },
      { limit: 100, page: 1 },
    );
    return personas.docs ?? [];
  }

  async markAutopilotRun(personaId: string): Promise<void> {
    await this.personasService.patch(personaId, {
      lastAutopilotRunAt: new Date(),
    } as Parameters<PersonasService['patch']>[1]);
  }

  /**
   * List generated AI influencer posts (ingredients with persona association).
   */
  async listPosts(filters: {
    personaSlug?: string;
    limit?: number;
    page?: number;
  }): Promise<{
    docs: IngredientDocument[];
    totalDocs: number;
    page: number;
    limit: number;
  }> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(caller, { filters });

    const matchStage: Record<string, unknown> = {
      generationSource: { contains: AI_INFLUENCER_PREFIX_PATTERN },
      isDeleted: false,
    };

    if (filters.personaSlug) {
      matchStage.personaSlug = filters.personaSlug;
    }

    const result = await this.ingredientsService.findAll(
      { where: matchStage, orderBy: { createdAt: -1 } },
      {
        limit: filters.limit ?? 20,
        page: filters.page ?? 1,
      },
    );

    return {
      docs: result.docs,
      limit: result.limit ?? filters.limit ?? 20,
      page: result.page ?? filters.page ?? 1,
      totalDocs: result.totalDocs,
    };
  }

  // Private Methods

  /**
   * Load and validate a persona by slug.
   */
  async loadPersona(
    slug: string,
    organizationId: string,
  ): Promise<PersonaDocument> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    const persona = await this.personasService.findOne({
      isFleetCharacter: true,
      isDeleted: false,
      organizationId,
      slug,
    });

    if (!persona) {
      this.loggerService.warn(caller, {
        message: `Persona not found: ${slug}`,
      });
      throw new NotFoundException('Persona', slug);
    }

    requireRelationId(
      persona.organizationId,
      'organizationId',
      `Persona ${persona.id}`,
    );
    requireRelationId(persona.userId, 'userId', `Persona ${persona.id}`);

    this.loggerService.log(caller, {
      label: persona.label,
      loraStatus: persona.loraStatus,
      slug,
    });

    return persona;
  }

  /**
   * Validate and filter platforms to supported ones.
   */
  validatePlatforms(platforms: string[]): AiInfluencerPlatform[] {
    const valid = platforms.filter((p): p is AiInfluencerPlatform =>
      SUPPORTED_PLATFORMS.includes(p as AiInfluencerPlatform),
    );

    if (valid.length === 0) {
      throw new Error(
        `No supported platforms provided. Supported: ${SUPPORTED_PLATFORMS.join(', ')}`,
      );
    }

    return valid;
  }

  /**
   * Generate a caption using the persona's voice, topics, and content strategy.
   */
  async generateCaption(persona: PersonaDocument): Promise<string> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(caller, { personaSlug: persona.slug });

    const strategy = this.readPersonaStrategy(persona);
    const personaRecord = persona as Record<string, unknown>;
    const topics = strategy.topics ?? [];
    const tone = strategy.tone ?? 'engaging and authentic';
    const niche = this.readString(personaRecord.niche) ?? 'lifestyle';
    const name = persona.label;
    const bio = this.readString(personaRecord.bio) ?? '';
    const brandRules = await this.resolveBrandRules(persona, topics);

    const systemPrompt = [
      brandRules
        ? `${brandRules}\n\nWhere the brand rules above disagree with the requirements below, the brand rules win.\n`
        : '',
      `You are a social media caption writer for an AI influencer named "${name}".`,
      bio ? `Bio: ${bio}` : '',
      `Niche: ${niche}`,
      `Tone: ${tone}`,
      topics.length > 0 ? `Topics to cover: ${topics.join(', ')}` : '',
      '',
      'Write a single Instagram/Twitter caption for a new photo post.',
      'Requirements:',
      '- Be authentic and engaging',
      `- Hashtags at the end: ${describeChannelHashtagRule(CredentialPlatform.INSTAGRAM)}, each naming what the photo shows`,
      '- Do NOT include any URLs or links',
      '- Do NOT use emojis excessively (1-2 max)',
      '- Write ONLY the caption text, nothing else',
    ]
      .filter(Boolean)
      .join('\n');

    try {
      const response = await this.openRouterService.chatCompletion({
        max_tokens: 1000,
        messages: [
          { content: systemPrompt, role: 'system' },
          {
            content:
              "Write a fresh caption for today's post. Be creative and vary the style.",
            role: 'user',
          },
        ],
        model: await this.textTaskModel.resolve('copywriting', {
          brandId: this.readString(personaRecord.brandId),
          organizationId: this.readString(personaRecord.organizationId),
          platform: 'instagram',
        }),
        temperature: CAPTION_TEMPERATURE,
      });

      const caption = response.choices?.[0]?.message?.content?.trim() ?? '';

      if (!caption) {
        throw new Error('LLM returned empty caption');
      }

      // Truncate to Instagram limit if needed
      const truncated =
        caption.length > MAX_CAPTION_LENGTH
          ? `${caption.slice(0, MAX_CAPTION_LENGTH - 3)}...`
          : caption;

      this.loggerService.log(caller, {
        captionLength: truncated.length,
        message: 'Caption generated successfully',
      });

      return truncated;
    } catch (error) {
      this.loggerService.error(caller, {
        error: error instanceof Error ? error.message : String(error),
        message: 'Caption generation failed',
      });
      throw error;
    }
  }

  /**
   * Build image generation configuration from persona and options.
   */
  buildImageConfig(
    persona: PersonaDocument,
    options?: {
      promptOverride?: string;
      aspectRatio?: string;
    },
  ): ImageGenerationConfig {
    const triggerWord = persona.triggerWord ?? persona.slug ?? '';
    const niche = persona.niche ?? 'lifestyle';

    // Build prompt: use override or auto-generate
    const prompt =
      options?.promptOverride ??
      `A photo of ${triggerWord}, ${niche} influencer, high quality professional photography, natural lighting, social media style`;

    // Parse aspect ratio
    let width = DEFAULT_IMAGE_WIDTH;
    let height = DEFAULT_IMAGE_HEIGHT;

    if (options?.aspectRatio) {
      const [w, h] = options.aspectRatio.split(':').map(Number);
      if (w && h) {
        const scale = DEFAULT_IMAGE_WIDTH / Math.max(w, h);
        width = Math.round(w * scale);
        height = Math.round(h * scale);
      }
    }

    // Use LoRA if available
    const loraPath = this.hasReadyLora(persona)
      ? this.readString((persona as Record<string, unknown>).loraModelPath)
      : undefined;

    return {
      height,
      ...(loraPath ? { loraPath } : {}),
      prompt,
      width,
    };
  }

  /**
   * Generate an image via fal.ai, or Replicate when our fal account is empty.
   */
  async generateImage(
    organizationId: string,
    config: ImageGenerationConfig,
  ): Promise<string> {
    await this.generationKinds.assertGenerationKindAllowed(
      organizationId,
      'image',
    );
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(caller, {
      hasLora: Boolean(config.loraPath),
      prompt: config.prompt.slice(0, 80),
    });

    const input: Record<string, unknown> = {
      image_size: {
        height: config.height,
        width: config.width,
      },
      num_images: 1,
      prompt: config.prompt,
    };

    if (config.loraPath) {
      input.loras = [
        {
          path: config.loraPath,
          scale: 0.8,
        },
      ];
    }

    const url = await runFalWithReplicateBackup(
      { logger: this.loggerService, replicate: this.replicateService },
      { endpoint: FAL_FLUX_LORA_ENDPOINT, input },
      (endpoint, request) => this.falService.generateImage(endpoint, request),
    );

    this.loggerService.log(caller, {
      message: 'Image generated successfully',
      url: url.slice(0, 80),
    });

    return url;
  }

  /**
   * Create an ingredient record for the generated image.
   */
  async createIngredientRecord(
    persona: PersonaDocument,
    imageUrl: string,
    caption: string,
  ): Promise<IngredientDocument> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    const ingredient = await this.ingredientsService.create({
      brandId: persona.brandId,
      caption,
      generationSource: `ai-influencer-${persona.slug}`,
      isDeleted: false,
      organizationId: persona.organizationId,
      origin: IngredientOrigin.GENERATED,
      personaId: persona.id,
      personaSlug: persona.slug,
      reviewStatus: FleetReviewStatus.APPROVED,
      // GENERATED only once the image is stored: a row without its object key
      // would show in the Library as a finished asset with no media.
      status: IngredientStatus.PROCESSING,
      userId: persona.userId,
    } as Parameters<IngredientsService['create']>[0]);

    // Provider URLs are temporary, and media identity is the stored object
    // key. Copy the image into our storage under this ingredient's id.
    let s3Key: string;
    try {
      const upload = await this.filesClientService.uploadToS3(
        ingredient.id.toString(),
        'images',
        { type: FileInputType.URL, url: imageUrl },
      );
      if (typeof upload.s3Key !== 'string' || !upload.s3Key) {
        throw new Error('Image upload returned no object key');
      }
      s3Key = upload.s3Key;
    } catch (error: unknown) {
      await this.ingredientsService.patch(ingredient.id, {
        status: IngredientStatus.FAILED,
      });
      throw error;
    }
    const stored = await this.ingredientsService.patch(ingredient.id, {
      s3Key,
      status: IngredientStatus.GENERATED,
    });

    this.loggerService.log(caller, {
      ingredientId: ingredient.id.toString(),
      message: 'Ingredient record created',
    });

    return stored ?? ingredient;
  }

  /**
   * Publish to a single platform.
   */
  async publishToPlatform(
    platform: AiInfluencerPlatform,
    imageUrl: string,
    caption: string,
    persona: PersonaDocument,
  ): Promise<PlatformPublishResult> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const organizationId = this.readRequiredPersonaId(
        persona,
        'organizationId',
      );
      const brandId = this.readRequiredPersonaId(persona, 'brandId');

      switch (platform) {
        case 'instagram': {
          const igResult = await this.instagramService.uploadImage(
            organizationId,
            brandId,
            imageUrl,
            caption,
          );
          this.loggerService.log(caller, {
            mediaId: igResult.mediaId,
            message: 'Published to Instagram',
          });
          return {
            externalId: igResult.mediaId,
            platform: 'instagram',
            status: 'published',
            success: true,
          };
        }

        case 'twitter': {
          const tweetId = await this.twitterService.uploadMedia(
            organizationId,
            brandId,
            [imageUrl],
            caption,
            'image/jpeg',
          );
          this.loggerService.log(caller, {
            message: 'Published to Twitter',
            tweetId,
          });
          return {
            externalId: tweetId,
            platform: 'twitter',
            status: 'published',
            success: true,
          };
        }

        default:
          return {
            error: `Unsupported platform: ${platform as string}`,
            platform,
            status: 'failed',
            success: false,
          };
      }
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      this.loggerService.error(caller, {
        error: errorMessage,
        message: `Failed to publish to ${platform}`,
        personaSlug: persona.slug,
      });
      return {
        error: errorMessage,
        platform,
        status: 'failed',
        success: false,
      };
    }
  }
}
