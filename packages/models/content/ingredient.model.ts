import { Ingredient as BaseIngredient } from '@genfeedai/client/models';
import {
  IngredientCategory,
  IngredientFormat,
  IngredientStatus,
} from '@genfeedai/contracts';
import type {
  IAsset,
  IBrand,
  IIngredient,
  IMetadata,
  IPrompt,
  ITag,
  MediaDeliveryGrant,
} from '@genfeedai/contracts/interfaces';
import { isFilesServiceHostname } from '@genfeedai/helpers';
import { EnvironmentService } from '@genfeedai/services/core/environment.service';
import { IngredientEndpoints } from '@genfeedai/utils/media/ingredients.util';
import { resolveIngredientReferenceUrl } from '@genfeedai/utils/media/reference.util';
import { User } from '@models/auth/user.model';
import { Metadata } from '@models/content/metadata.model';
import { Prompt } from '@models/content/prompt.model';
import { Asset } from '@models/ingredients/asset.model';
import { Brand } from '@models/organization/brand.model';

const HTTP_PROTOCOL_PREFIX_PATTERN = /^https?:\/\//;
const INLINE_URL_SCHEME_PATTERN = /^(?:data:|blob:)/i;
const TRAILING_SLASHES_PATTERN = /\/+$/;
const LEADING_SLASHES_PATTERN = /^\/+/;
const LOCAL_STORAGE_PREFIX_PATTERN = /^local\//;

export class Ingredient extends BaseIngredient {
  private _ingredientUrl: string = '';
  private _thumbnailUrl?: string;

  declare public mediaDelivery?: MediaDeliveryGrant;
  declare public cdnUrl?: string | null;
  declare public s3Key?: string | null;
  declare public generationPrompt?: string | null;
  declare public modelUsed?: string | null;
  declare public altText?: string | null;
  declare public version?: number;
  public isPlaying: boolean = false;
  public isFavorite: boolean = false;
  public isVoteAnimating: boolean = false;

  constructor(partial: Partial<IIngredient>) {
    super(partial);

    this.isPlaying = false;
    this.isFavorite = partial?.isFavorite || false;
    this.isVoteAnimating = false;
    this._thumbnailUrl =
      typeof partial?.thumbnailUrl === 'string' && partial.thumbnailUrl.trim()
        ? partial.thumbnailUrl
        : undefined;

    if (partial?.brand && typeof partial.brand === 'object') {
      this.brand = new Brand(partial.brand);
    }

    if (typeof partial?.user === 'string') {
      this.user = partial.user;
    } else if (partial?.user && typeof partial.user === 'object') {
      this.user = new User(partial.user);
    }

    if (typeof partial?.metadata === 'string') {
      this.metadata = partial.metadata;
    } else if (partial?.metadata && typeof partial.metadata === 'object') {
      this.metadata = new Metadata(partial.metadata);
    }

    if (partial?.references && partial.references.length > 0) {
      if (typeof partial.references[0] === 'string') {
        this.references = partial.references as string[];
      } else {
        const references = partial.references as IAsset[];
        this.references = references.map((r: IAsset) =>
          typeof r === 'string' ? r : new Asset(r),
        );
      }
    } else {
      this.references = [];
    }

    if (typeof partial?.prompt === 'string') {
      this.prompt = partial.prompt as unknown as Prompt;
    } else if (partial?.prompt && typeof partial.prompt === 'object') {
      this.prompt = new Prompt(partial.prompt);
    }

    if (typeof partial?.script === 'string') {
      this.script = partial.script;
    } else if (partial?.script && typeof partial.script === 'object') {
      this.script = new Ingredient(partial.script) as unknown as IIngredient;
    }

    if (typeof partial?.parent === 'string') {
      this.parent = partial.parent;
    } else if (partial?.parent) {
      this.parent = new Ingredient(partial.parent) as unknown as IIngredient;
    }

    if (partial?.sources && partial.sources.length > 0) {
      if (typeof partial.sources[0] === 'string') {
        this.sources = partial.sources as string[];
      } else {
        const sources = partial.sources as IIngredient[];
        this.sources = sources.map((s: IIngredient) =>
          typeof s === 'string' ? s : new Ingredient(s),
        ) as unknown as IIngredient[];
      }
    } else {
      this.sources = [];
    }
    this.tags = partial?.tags || [];
  }

  private get metadataObj(): IMetadata | undefined {
    return this.metadata as IMetadata | undefined;
  }

  public get metadataLabel(): string | undefined {
    return this.metadataObj?.label || undefined;
  }

  public get metadataDescription(): string {
    return this.metadataObj?.description ?? '';
  }

  public get metadataWidth(): number {
    return this.metadataObj?.width ?? 1080;
  }

  public get metadataHeight(): number {
    return this.metadataObj?.height ?? 1920;
  }

  public get metadataExtension(): string {
    return this.metadataObj?.extension ?? '';
  }

  public get metadataDuration(): number {
    return this.metadataObj?.duration ?? 8;
  }

  public get metadataSize(): number {
    return this.metadataObj?.size ?? 0;
  }

  public get metadataModel(): string {
    return this.metadataObj?.model ?? '';
  }

  public get metadataModelLabel(): string {
    return this.metadataObj?.modelLabel ?? this.metadataObj?.model ?? '';
  }

  public get metadataStyle(): string {
    return this.metadataObj?.style ?? '';
  }

  public get metadataTags(): ITag[] {
    return this.metadataObj?.tags ?? [];
  }

  public get primaryReference(): IAsset | string | undefined {
    if (!Array.isArray(this.references) || this.references.length === 0) {
      return undefined;
    }

    return this.references[0] as IAsset | string | undefined;
  }

  public resolveReferenceUrl(
    reference: IAsset | string | undefined,
  ): string | null {
    if (!reference) {
      return null;
    }

    return resolveIngredientReferenceUrl(reference);
  }

  public get primaryReferenceUrl(): string | undefined {
    return resolveIngredientReferenceUrl(this.references) ?? undefined;
  }

  public get aspectRatio(): string {
    const width = this.metadataWidth;
    const height = this.metadataHeight;

    if (width === height) {
      return 'aspect-square';
    }
    return width > height ? 'aspect-[16/9]' : 'aspect-[9/16]';
  }

  public get brandLogoUrl(): string {
    const logo = (this.brand as IBrand)?.logo as IAsset | string | undefined;
    const logoId = typeof logo === 'string' ? logo : logo?.id;
    if (logoId) {
      return `${EnvironmentService.cdnUrl}/logos/${logoId}`;
    }
    return `${EnvironmentService.assetsEndpoint}/placeholders/square.jpg`;
  }

  public get promptText(): string {
    if (typeof this.prompt === 'string') {
      return this.prompt;
    }
    const promptObj = this.prompt as IPrompt | undefined;
    return promptObj?.enhanced || promptObj?.original || '';
  }

  public get ingredientFormat(): IngredientFormat {
    const width = this.metadataWidth;
    const height = this.metadataHeight;

    if (width > height) {
      return IngredientFormat.LANDSCAPE;
    }
    return width < height ? IngredientFormat.PORTRAIT : IngredientFormat.SQUARE;
  }

  public get ingredientUrl(): string {
    if (this.mediaDelivery) {
      return this.mediaDelivery.state === 'READY'
        ? (this.mediaDelivery.url ?? '')
        : '';
    }
    const assetsEndpoint = EnvironmentService.assetsEndpoint;
    const isAudioCategory =
      this.category === IngredientCategory.VOICE ||
      this.category === IngredientCategory.MUSIC;

    if (
      this.status === IngredientStatus.PROCESSING ||
      this.status === IngredientStatus.FAILED
    ) {
      const placeholderFormat = isAudioCategory
        ? 'square'
        : this.ingredientFormat;
      this._ingredientUrl = `${assetsEndpoint}/placeholders/${placeholderFormat}.jpg`;
      return this._ingredientUrl;
    }

    if (this._ingredientUrl !== '') {
      return this._ingredientUrl;
    }

    const storageUrl = this.resolveStorageUrl(this.cdnUrl, this.s3Key);
    if (storageUrl) {
      this._ingredientUrl = storageUrl;
      return this._ingredientUrl;
    }

    const ingredientCategory = this.category
      .toUpperCase()
      .replace('-', '_') as keyof typeof IngredientCategory;

    const endpoint = IngredientEndpoints.getEndpoint(ingredientCategory);
    this._ingredientUrl = `${EnvironmentService.ingredientsEndpoint}/${endpoint}/${this.id}`;
    return this._ingredientUrl;
  }

  private resolveStorageUrl(
    cdnUrl?: string | null,
    s3Key?: string | null,
  ): string | undefined {
    const normalizedCdnUrl = this.normalizeStorageUrl(cdnUrl);
    if (normalizedCdnUrl) {
      return normalizedCdnUrl;
    }

    const normalizedS3Key = this.normalizeStoragePath(s3Key);
    if (normalizedS3Key) {
      return `${this.publicCdnOrigin()}/${normalizedS3Key}`;
    }

    return undefined;
  }

  private normalizeStorageUrl(value?: string | null): string | undefined {
    const trimmed = value?.trim();
    if (!trimmed) {
      return undefined;
    }

    if (HTTP_PROTOCOL_PREFIX_PATTERN.test(trimmed)) {
      return this.rewriteFilesServiceUrl(trimmed) ?? trimmed;
    }

    if (INLINE_URL_SCHEME_PATTERN.test(trimmed)) {
      return trimmed;
    }

    const normalizedPath = this.normalizeStoragePath(trimmed);
    return normalizedPath
      ? `${this.publicCdnOrigin()}/${normalizedPath}`
      : undefined;
  }

  private rewriteFilesServiceUrl(url: string): string | undefined {
    try {
      const parsed = new URL(url);
      const isLocalDiskPath = parsed.pathname.startsWith('/local/');
      if (!isFilesServiceHostname(parsed.hostname) && !isLocalDiskPath) {
        return undefined;
      }

      const key = this.normalizeStoragePath(parsed.pathname);
      return key ? `${this.publicCdnOrigin()}/${key}` : undefined;
    } catch {
      return undefined;
    }
  }

  private publicCdnOrigin(): string {
    const cdn = EnvironmentService.cdnUrl.replace(TRAILING_SLASHES_PATTERN, '');
    try {
      if (isFilesServiceHostname(new URL(cdn).hostname)) {
        return 'https://staging-cdn.genfeed.ai';
      }
    } catch {
      return cdn;
    }
    return cdn;
  }

  private normalizeStoragePath(value?: string | null): string | undefined {
    const trimmed = value
      ?.trim()
      .replace(LEADING_SLASHES_PATTERN, '')
      .replace(LOCAL_STORAGE_PREFIX_PATTERN, '');
    return trimmed || undefined;
  }

  public set thumbnailUrl(value: string | undefined) {
    this._thumbnailUrl =
      typeof value === 'string' && value.trim() ? value : undefined;
  }

  public get thumbnailUrl(): string | undefined {
    if (this.mediaDelivery) {
      if (
        this.mediaDelivery.state === 'READY' &&
        this.mediaDelivery.thumbnailUrl
      ) {
        return this.mediaDelivery.thumbnailUrl;
      }
      if (
        this.category === IngredientCategory.IMAGE ||
        this.category === IngredientCategory.IMAGE_EDIT
      ) {
        return undefined;
      }
    } else if (this._thumbnailUrl) {
      return this.normalizeStorageUrl(this._thumbnailUrl);
    }

    const assetsEndpoint = EnvironmentService.assetsEndpoint;

    switch (this.category) {
      case IngredientCategory.VIDEO:
        return `${assetsEndpoint}/placeholders/${this.ingredientFormat}.jpg`;
      case IngredientCategory.MUSIC:
        return `${assetsEndpoint}/placeholders/square.jpg`;
      default:
        return undefined;
    }
  }
}
