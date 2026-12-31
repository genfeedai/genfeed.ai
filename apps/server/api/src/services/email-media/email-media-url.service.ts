import { createHmac, timingSafeEqual } from 'node:crypto';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { requireStoredMediaKey } from '@api/services/media-urls/media-delivery-policy.util';
import { MediaUrlService } from '@api/services/media-urls/media-url.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { IngredientCategory } from '@genfeedai/contracts';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { Traced } from '@libs/tracing/traced';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import { Injectable } from '@nestjs/common';
import axios from 'axios';

/** An email is read for weeks; the link keeps working that long. */
export const EMAIL_MEDIA_TOKEN_TTL_MS = 90 * 24 * 60 * 60 * 1000;

/**
 * The API mounts every controller under this prefix (`setGlobalPrefix` in
 * `main.ts`), so a link to `/email-media/...` is a 404 and every tile in the
 * email breaks.
 */
export const EMAIL_MEDIA_ROUTE_PREFIX = 'v1';

/**
 * Longest edge of a preview. A tile shows at 152px and a hero at 496px; 640px
 * is sharp on both at 1x and acceptable on a retina tile, and a JPEG of it is
 * tens of kilobytes where a generated original is megabytes.
 */
export const EMAIL_PREVIEW_MAX_EDGE_PX = 640;
const EMAIL_PREVIEW_JPEG_QUALITY = 78;
/** Behind a transparent PNG; matches the tile panel in the email. */
const EMAIL_PREVIEW_BACKGROUND = '#161616';
/** The frame a video's still is taken from, as in the generation webhook. */
const VIDEO_STILL_SECONDS = 1;
const SOURCE_FETCH_TIMEOUT_MS = 8_000;
const SOURCE_MAX_BYTES = 40 * 1024 * 1024;
/** Decoded size cap, so a small file that expands to a huge raster is refused. */
const SOURCE_MAX_PIXELS = 100_000_000;
/** Rendered previews kept per instance; each is tens of kilobytes. */
const PREVIEW_CACHE_ENTRIES = 256;

export interface EmailMediaPreview {
  body: Buffer;
  contentType: string;
}

const TOKEN_DOMAIN = 'genfeed-email-media-v1';
const THUMBNAIL_STORAGE_PREFIX = 'ingredients/thumbnails/';
/** Copies of public provider profile photos (`credentials.externalAvatar`). */
const SOCIAL_AVATAR_STORAGE_PREFIX = 'ingredients/social-avatars/';
/** A self-hosted URL is `/local/<key>`, with or without a host. */
const STORED_PATH_PREFIX_PATTERN = /^\/(?:local\/)?/;

/**
 * The object key of a mirrored profile picture. Only the key is kept from the
 * stored URL, so it always names our own copy and never another host's file.
 */
export function socialAvatarStorageKey(
  avatarUrl: string | null | undefined,
): string | null {
  if (!avatarUrl) return null;
  try {
    const key = requireStoredMediaKey({
      s3Key: decodeURIComponent(
        new URL(avatarUrl, 'http://localhost').pathname,
      ).replace(STORED_PATH_PREFIX_PATTERN, ''),
    });
    return key.startsWith(SOCIAL_AVATAR_STORAGE_PREFIX) ? key : null;
  } catch {
    return null;
  }
}

interface EmailMediaSource {
  cacheKey: string;
  sourceId: string;
  sourceUrl: string;
  /** Set when a video has no stored still yet: `sourceUrl` is then the video. */
  stillFor?: { ingredientId: string; organizationId: string };
}

interface EmailMediaClaim {
  /** Ingredient id, or the connected account's id when `k` is `avatar`. */
  i: string;
  /** Set when the claim opens a connected account's profile picture. */
  k?: 'avatar';
  /** Organization id; the lookup is scoped to it. */
  o: string;
  /** Expiry, epoch seconds. */
  e: number;
}

/**
 * Previews for generated media and account pictures in emails.
 *
 * Once authorized media delivery is on, ingredient objects are only reachable
 * through short-lived CloudFront signatures, and an email bakes its image URLs
 * in at send time and is opened hours or weeks later. So the email carries a
 * stable link to the API instead: an HMAC-signed claim naming one ingredient
 * in one organization. Opening it checks the claim, reads the ingredient inside
 * that organization and redirects to a freshly signed CDN URL. The claim opens
 * one still (an image, a video's thumbnail or a connected account's profile
 * picture), nothing else, and expires.
 */
@Traced()
@Injectable()
export class EmailMediaUrlService {
  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly urls: MediaUrlService,
    private readonly logger: LoggerService,
    private readonly files: FilesClientService,
  ) {}

  /**
   * Rendered previews by ingredient and source object, newest last, so the
   * fetch and the re-encode happen once per instance for a still. The claim
   * and the live ingredient lookup run before it is read, so a deleted asset
   * never reaches it.
   */
  private readonly previews = new Map<string, EmailMediaPreview>();
  private readonly rendering = new Map<
    string,
    Promise<EmailMediaPreview | null>
  >();

  /**
   * The URL an email puts in an `<img>` for an image or video; `null` for other
   * categories or when nothing can be shown (the email then draws a tile).
   */
  previewUrl(
    asset: { id: string; category: string },
    organizationId: string,
    now = Date.now(),
  ): string | null {
    if (
      asset.category !== IngredientCategory.IMAGE &&
      asset.category !== IngredientCategory.VIDEO
    )
      return null;
    if (!this.config.isAuthorizedMediaDeliveryEnabled) {
      // Not signed on this deployment: the CDN still is public.
      const endpoint = this.config.ingredientsEndpoint;
      if (!endpoint) return null;
      return asset.category === IngredientCategory.VIDEO
        ? `${endpoint}/thumbnails/${asset.id}`
        : `${endpoint}/images/${asset.id}`;
    }
    return this.claimUrl({ i: asset.id, o: organizationId }, now);
  }

  /**
   * The URL an email puts in an `<img>` for a connected account's profile
   * picture; `null` when we hold no copy of it (the email draws an initial).
   */
  avatarUrl(
    account: { externalAvatar: string | null; id: string },
    organizationId: string,
    now = Date.now(),
  ): string | null {
    const key = socialAvatarStorageKey(account.externalAvatar);
    if (!key) return null;
    if (!this.config.isAuthorizedMediaDeliveryEnabled) {
      // An email needs an absolute URL; a self-hosted avatar is stored without a host.
      return this.urls.buildUrl(key, { isSignable: false });
    }
    return this.claimUrl(
      { i: account.id, k: 'avatar', o: organizationId },
      now,
    );
  }

  private claimUrl(
    claim: Omit<EmailMediaClaim, 'e'>,
    now: number,
  ): string | null {
    const token = this.sign({
      ...claim,
      e: Math.floor((now + EMAIL_MEDIA_TOKEN_TTL_MS) / 1000),
    });
    return token
      ? `${this.config.apiUrl}/${EMAIL_MEDIA_ROUTE_PREFIX}/email-media/${encodeURIComponent(token)}`
      : null;
  }

  private async lookup(token: string, now: number): Promise<EmailMediaSource> {
    const claim = this.verify(token, now);
    if (!claim) throw new NotFoundException('Preview is unavailable');
    if (claim.k === 'avatar') return this.lookupAvatar(claim);
    const ingredient = await runWithTenantContext(
      { organizationId: claim.o },
      () =>
        this.prisma.ingredient.findFirst({
          select: {
            category: true,
            id: true,
            s3Key: true,
            thumbnailKey: true,
          },
          where: scopedWhere(claim.o, {
            category: {
              in: [IngredientCategory.IMAGE, IngredientCategory.VIDEO],
            },
            id: claim.i,
          }),
        }),
    );
    if (!ingredient) throw new NotFoundException('Preview is unavailable');
    // A key the media policy would refuse to sign is no preview either.
    try {
      const isVideo = ingredient.category === IngredientCategory.VIDEO;
      const key = requireStoredMediaKey({
        s3Key: (isVideo && ingredient.thumbnailKey) || ingredient.s3Key,
      });
      return {
        cacheKey: `${ingredient.id}:${key}`,
        sourceId: ingredient.id,
        sourceUrl: this.urls.buildUrl(key),
        ...(isVideo && !ingredient.thumbnailKey
          ? {
              stillFor: {
                ingredientId: ingredient.id,
                organizationId: claim.o,
              },
            }
          : {}),
      };
    } catch {
      throw new NotFoundException('Preview is unavailable');
    }
  }

  private async lookupAvatar(
    claim: EmailMediaClaim,
  ): Promise<EmailMediaSource> {
    const credential = await runWithTenantContext(
      { organizationId: claim.o },
      () =>
        this.prisma.credential.findFirst({
          select: { externalAvatar: true, id: true },
          where: scopedWhere(claim.o, { id: claim.i }),
        }),
    );
    const key = socialAvatarStorageKey(credential?.externalAvatar ?? null);
    if (!credential || !key)
      throw new NotFoundException('Preview is unavailable');
    return {
      cacheKey: `avatar:${credential.id}:${key}`,
      sourceId: credential.id,
      sourceUrl: this.urls.buildUrl(key),
    };
  }

  /**
   * The still for a valid claim, resized for an email: the email links the
   * image rather than carrying it, so what size costs is the recipient's load
   * time. `null` when the source cannot be fetched or decoded; the caller then
   * sends the reader to the signed original instead of a broken tile. A video
   * whose still cannot be made opens nothing: its claim never opens the video.
   */
  async renderPreview(
    token: string,
    now = Date.now(),
  ): Promise<{ preview: EmailMediaPreview | null; sourceUrl: string }> {
    const source = await this.lookup(token, now);
    const { cacheKey, sourceUrl } = source;
    const cached = this.previews.get(cacheKey);
    if (cached) {
      // Touch it, so the entry that goes first is the one read longest ago.
      this.previews.delete(cacheKey);
      this.previews.set(cacheKey, cached);
      return { preview: cached, sourceUrl };
    }
    let rendering = this.rendering.get(cacheKey);
    if (!rendering) {
      rendering = this.render(source).finally(() =>
        this.rendering.delete(cacheKey),
      );
      this.rendering.set(cacheKey, rendering);
    }
    const preview = await rendering;
    if (preview) this.remember(cacheKey, preview);
    else if (source.stillFor)
      throw new NotFoundException('Preview is unavailable');
    return { preview, sourceUrl };
  }

  private remember(cacheKey: string, preview: EmailMediaPreview): void {
    this.previews.delete(cacheKey);
    this.previews.set(cacheKey, preview);
    for (const oldest of this.previews.keys()) {
      if (this.previews.size <= PREVIEW_CACHE_ENTRIES) break;
      this.previews.delete(oldest);
    }
  }

  /**
   * Takes a still from a video that has none and saves its key on the
   * ingredient, so it is taken once and is deleted with the video.
   */
  private async createStill(
    videoUrl: string,
    scope: { ingredientId: string; organizationId: string },
  ): Promise<string> {
    const { thumbnailUrl } = (await this.files.generateThumbnail(
      videoUrl,
      scope.ingredientId,
      VIDEO_STILL_SECONDS,
    )) as { thumbnailUrl?: unknown };
    if (typeof thumbnailUrl !== 'string')
      throw new Error('The video still could not be made');
    // A signed storage URL carries the key after the host, or after the bucket.
    const path = decodeURIComponent(new URL(thumbnailUrl).pathname);
    const start = path.indexOf(THUMBNAIL_STORAGE_PREFIX);
    if (start < 0) throw new Error('The video still has no stored key');
    const thumbnailKey = requireStoredMediaKey({ s3Key: path.slice(start) });
    await runWithTenantContext({ organizationId: scope.organizationId }, () =>
      this.prisma.ingredient.updateMany({
        data: { thumbnailKey },
        where: scopedWhere(scope.organizationId, {
          id: scope.ingredientId,
          thumbnailKey: null,
        }),
      }),
    );
    return thumbnailUrl;
  }

  private async render(
    source: EmailMediaSource,
  ): Promise<EmailMediaPreview | null> {
    try {
      const stillUrl = source.stillFor
        ? await this.createStill(source.sourceUrl, source.stillFor)
        : source.sourceUrl;
      const { data } = await axios.get<ArrayBuffer>(stillUrl, {
        maxContentLength: SOURCE_MAX_BYTES,
        maxRedirects: 0,
        responseType: 'arraybuffer',
        timeout: SOURCE_FETCH_TIMEOUT_MS,
      });
      // The files service opens the image: this process never decodes it.
      const { outputs } = await this.files.processImage(Buffer.from(data), {
        limitInputPixels: SOURCE_MAX_PIXELS,
        outputs: [
          {
            encode: {
              format: 'jpeg',
              mozjpeg: true,
              quality: EMAIL_PREVIEW_JPEG_QUALITY,
            },
            steps: [
              { op: 'rotate' },
              {
                fit: 'inside',
                height: EMAIL_PREVIEW_MAX_EDGE_PX,
                op: 'resize',
                width: EMAIL_PREVIEW_MAX_EDGE_PX,
                withoutEnlargement: true,
              },
              { background: EMAIL_PREVIEW_BACKGROUND, op: 'flatten' },
            ],
          },
        ],
      });
      const body = outputs[0]?.data;
      if (!body) throw new Error('The preview could not be rendered');
      return { body, contentType: 'image/jpeg' };
    } catch (error: unknown) {
      this.logger.warn(
        `${EmailMediaUrlService.name} could not render a preview`,
        { error: getErrorMessage(error), sourceId: source.sourceId },
      );
      return null;
    }
  }

  private secret(): string | undefined {
    return this.config.cdnSigningPrivateKey;
  }

  private mac(payload: string, secret: string): Buffer {
    return createHmac('sha256', secret)
      .update(`${TOKEN_DOMAIN}.${payload}`)
      .digest();
  }

  private sign(claim: EmailMediaClaim): string | null {
    const secret = this.secret();
    if (!secret) return null;
    const payload = Buffer.from(JSON.stringify(claim)).toString('base64url');
    return `${payload}.${this.mac(payload, secret).toString('base64url')}`;
  }

  private verify(token: string, now: number): EmailMediaClaim | null {
    const secret = this.secret();
    const [payload, signature, ...rest] = token.split('.');
    if (!secret || !payload || !signature || rest.length > 0) return null;
    const expected = this.mac(payload, secret);
    const actual = Buffer.from(signature, 'base64url');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
      return null;
    try {
      const claim = JSON.parse(
        Buffer.from(payload, 'base64url').toString('utf8'),
      ) as Partial<EmailMediaClaim>;
      if (
        typeof claim.i !== 'string' ||
        typeof claim.o !== 'string' ||
        typeof claim.e !== 'number' ||
        claim.e * 1000 < now ||
        (claim.k !== undefined && claim.k !== 'avatar')
      )
        return null;
      return {
        e: claim.e,
        i: claim.i,
        o: claim.o,
        ...(claim.k ? { k: claim.k } : {}),
      };
    } catch {
      return null;
    }
  }
}
