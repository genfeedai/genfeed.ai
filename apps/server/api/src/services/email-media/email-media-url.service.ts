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

interface EmailMediaClaim {
  /** Ingredient id. */
  i: string;
  /** Organization id; the lookup is scoped to it. */
  o: string;
  /** Expiry, epoch seconds. */
  e: number;
}

/**
 * Previews for generated media in emails.
 *
 * Once authorized media delivery is on, ingredient objects are only reachable
 * through short-lived CloudFront signatures, and an email bakes its image URLs
 * in at send time and is opened hours or weeks later. So the email carries a
 * stable link to the API instead: an HMAC-signed claim naming one ingredient
 * in one organization. Opening it checks the claim, reads the ingredient inside
 * that organization and redirects to a freshly signed CDN URL. The claim opens
 * one still (an image, or a video's thumbnail), nothing else, and expires.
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
    const token = this.sign({
      e: Math.floor((now + EMAIL_MEDIA_TOKEN_TTL_MS) / 1000),
      i: asset.id,
      o: organizationId,
    });
    return token
      ? `${this.config.apiUrl}/${EMAIL_MEDIA_ROUTE_PREFIX}/email-media/${encodeURIComponent(token)}`
      : null;
  }

  /** The signed CDN URL a valid claim stands for; throws when it stands for none. */
  async resolve(token: string, now = Date.now()): Promise<string> {
    return (await this.lookup(token, now)).sourceUrl;
  }

  private async lookup(
    token: string,
    now: number,
  ): Promise<{ cacheKey: string; ingredientId: string; sourceUrl: string }> {
    const claim = this.verify(token, now);
    if (!claim) throw new NotFoundException('Preview is unavailable');
    const ingredient = await runWithTenantContext(
      { organizationId: claim.o },
      () =>
        this.prisma.ingredient.findFirst({
          select: { category: true, id: true, s3Key: true },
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
      const key = requireStoredMediaKey({
        s3Key:
          ingredient.category === IngredientCategory.VIDEO
            ? `${THUMBNAIL_STORAGE_PREFIX}${ingredient.id}`
            : ingredient.s3Key,
      });
      return {
        cacheKey: `${ingredient.id}:${key}`,
        ingredientId: ingredient.id,
        sourceUrl: this.urls.buildUrl(key),
      };
    } catch {
      throw new NotFoundException('Preview is unavailable');
    }
  }

  /**
   * The still for a valid claim, resized for an email: the email links the
   * image rather than carrying it, so what size costs is the recipient's load
   * time. `null` when the source cannot be fetched or decoded; the caller then
   * sends the reader to the signed original instead of a broken tile.
   */
  async renderPreview(
    token: string,
    now = Date.now(),
  ): Promise<{ preview: EmailMediaPreview | null; sourceUrl: string }> {
    const { cacheKey, ingredientId, sourceUrl } = await this.lookup(token, now);
    const cached = this.previews.get(cacheKey);
    if (cached) {
      // Touch it, so the entry that goes first is the one read longest ago.
      this.previews.delete(cacheKey);
      this.previews.set(cacheKey, cached);
      return { preview: cached, sourceUrl };
    }
    let rendering = this.rendering.get(cacheKey);
    if (!rendering) {
      rendering = this.render(sourceUrl, ingredientId).finally(() =>
        this.rendering.delete(cacheKey),
      );
      this.rendering.set(cacheKey, rendering);
    }
    const preview = await rendering;
    if (preview) this.remember(cacheKey, preview);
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

  private async render(
    sourceUrl: string,
    ingredientId: string,
  ): Promise<EmailMediaPreview | null> {
    try {
      const { data } = await axios.get<ArrayBuffer>(sourceUrl, {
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
        `${EmailMediaUrlService.name} could not render a preview, sending the reader to the original`,
        { error: getErrorMessage(error), ingredientId },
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
        claim.e * 1000 < now
      )
        return null;
      return { e: claim.e, i: claim.i, o: claim.o };
    } catch {
      return null;
    }
  }
}
