import type { Agent as HttpsAgent } from 'node:https';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { UPLOAD_HTTP_TIMEOUT_MS } from '@api/constants/http-timeout.constant';
import type { ProviderVerificationPage } from '@api/services/integrations/publishers/interfaces/publish-verification.interface';
import type { PublishContext } from '@api/services/integrations/publishers/interfaces/publisher.interface';
import { parseGhostVerificationPage } from '@api/services/integrations/publishers/publisher-article-verification-pages.util';
import {
  PROVIDER_VERIFICATION_PAGE_SIZE,
  PROVIDER_VERIFICATION_REQUEST_TIMEOUT_MS,
} from '@api/services/integrations/publishers/publisher-verification.util';
import { trimTrailingCharacter } from '@api/shared/utils/string/linear-string.util';
import { createSafeWebhookHttpsAgent } from '@api/shared/utils/webhook-validator/webhook-validator.util';
import { CredentialPlatform } from '@genfeedai/contracts';
import type {
  GhostImageUploadResponse,
  GhostPostResponse,
  GhostPostsApiResponse,
  GhostSiteApiResponse,
  GhostSiteInfo,
  GhostTag,
} from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import jwt from 'jsonwebtoken';
import { firstValueFrom } from 'rxjs';

const HTTP_SCHEME_PATTERN = /^https?:\/\//i;

@Traced()
@Injectable()
export class GhostService {
  private readonly constructorName = String(this.constructor.name);

  constructor(
    private readonly credentialsService: CredentialsService,
    private readonly loggerService: LoggerService,
    private readonly httpService: HttpService,
  ) {}

  /**
   * Generate a Ghost Admin API JWT from an API key.
   * The API key format is `{id}:{secret}`.
   * JWT is signed with HMAC-SHA256, kid=id, exp=5 minutes.
   */
  public generateToken(apiKey: string): string {
    const [id, secret] = apiKey.split(':');

    if (!id || !secret) {
      throw new Error(
        'Invalid Ghost Admin API key format. Expected format: {id}:{secret}',
      );
    }

    const iat = Math.floor(Date.now() / 1000);
    const exp = iat + 5 * 60; // 5 minutes

    return jwt.sign(
      {
        aud: '/admin/',
        exp,
        iat,
      },
      Buffer.from(secret, 'hex'),
      {
        algorithm: 'HS256',
        header: {
          alg: 'HS256',
          kid: id,
          typ: 'JWT',
        },
      },
    );
  }

  /**
   * Change the title and body of a post already on the Ghost site. Ghost's
   * Admin API takes `PUT /admin/posts/{id}/` and requires the post's current
   * `updated_at` for collision detection, so the post is read first and its
   * timestamp sent back. The body goes as HTML with `source=html`, the same
   * way `createPost` sends it.
   */
  public async updatePost(
    ghostUrl: string,
    apiKey: string,
    postId: string,
    changes: { html: string; title: string },
  ): Promise<void> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    let agent: HttpsAgent | undefined;

    try {
      const apiUrl = `${this.normalizeUrl(ghostUrl)}/ghost/api/admin/posts/${encodeURIComponent(postId)}/`;
      agent = await createSafeWebhookHttpsAgent(apiUrl);
      const headers = {
        Authorization: `Ghost ${this.generateToken(apiKey)}`,
        'Content-Type': 'application/json',
      };

      const current = await firstValueFrom(
        this.httpService.get<GhostPostsApiResponse>(apiUrl, {
          headers,
          httpsAgent: agent,
          maxRedirects: 0,
        }),
      );
      const updatedAt = current.data.posts[0]?.updated_at;
      if (!updatedAt) {
        throw new Error('Ghost returned no post to edit');
      }

      const response = await firstValueFrom(
        this.httpService.put<GhostPostsApiResponse>(
          apiUrl,
          {
            posts: [
              {
                html: changes.html,
                title: changes.title,
                updated_at: updatedAt,
              },
            ],
          },
          {
            headers,
            httpsAgent: agent,
            maxRedirects: 0,
            params: { source: 'html' },
          },
        ),
      );
      if (!response.data.posts[0]?.id) {
        throw new Error('Ghost did not confirm the edit');
      }
      this.loggerService.log(`${url} success`, { postId });
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    } finally {
      agent?.destroy();
    }
  }

  async listPublishVerificationPage(
    context: PublishContext,
    startedAt: Date,
    cursor?: string,
  ): Promise<ProviderVerificationPage> {
    const credential = await this.getCredentialApiKey(
      context.organizationId,
      context.brandId,
      context.credential.id,
    );
    if (!credential || credential.ghostUrl !== context.credential.externalId)
      throw new Error('Ghost verification account unavailable or changed');
    const endpoint = `${this.normalizeUrl(credential.ghostUrl)}/ghost/api/admin/posts/`;
    const target = new URL(endpoint);
    if (target.username || target.password || target.search || target.hash)
      throw new Error('Ghost verification instance URL unavailable');
    const agent = await createSafeWebhookHttpsAgent(endpoint);
    const page = cursor ? Number(cursor) : 1;
    try {
      const result = await firstValueFrom(
        this.httpService.get<unknown>(endpoint, {
          headers: {
            Authorization: `Ghost ${this.generateToken(credential.apiKey)}`,
          },
          httpsAgent: agent,
          maxRedirects: 0,
          params: {
            limit: PROVIDER_VERIFICATION_PAGE_SIZE,
            page,
            formats: 'html',
            filter: `created_at:>='${new Date(Math.floor(startedAt.getTime() / 1000) * 1000 - 1000).toISOString()}'`,
          },
          timeout: PROVIDER_VERIFICATION_REQUEST_TIMEOUT_MS,
        }),
      );
      return parseGhostVerificationPage(result.data, page);
    } finally {
      agent.destroy();
    }
  }

  /**
   * Create a post on Ghost via the Admin API.
   */
  public async createPost(
    ghostUrl: string,
    apiKey: string,
    title: string,
    html: string,
    status: 'draft' | 'published' = 'draft',
    featureImage?: string,
    tags?: string[],
  ): Promise<GhostPostResponse> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    let agent: HttpsAgent | undefined;

    try {
      const token = this.generateToken(apiKey);
      const apiUrl = `${this.normalizeUrl(ghostUrl)}/ghost/api/admin/posts/`;
      agent = await createSafeWebhookHttpsAgent(apiUrl);

      const ghostTags: GhostTag[] | undefined = tags?.map((tag) => ({
        name: tag,
      }));

      const response = await firstValueFrom(
        this.httpService.post<GhostPostsApiResponse>(
          apiUrl,
          {
            posts: [
              {
                feature_image: featureImage,
                html,
                status,
                tags: ghostTags,
                title,
              },
            ],
          },
          {
            headers: {
              Authorization: `Ghost ${token}`,
              'Content-Type': 'application/json',
            },
            httpsAgent: agent,
            maxRedirects: 0,
            // Ghost ignores `html` on create unless the request names HTML as
            // the content source; without it the post body is empty.
            params: { source: 'html' },
          },
        ),
      );

      this.loggerService.log(`${url} success`, {
        postId: response.data.posts[0]?.id,
        status,
      });

      return response.data.posts[0];
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    } finally {
      agent?.destroy();
    }
  }

  /**
   * Upload an image to Ghost via the Admin API.
   */
  public async uploadImage(
    ghostUrl: string,
    apiKey: string,
    imageBuffer: Buffer,
    fileName: string,
  ): Promise<string> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    let agent: HttpsAgent | undefined;

    try {
      const token = this.generateToken(apiKey);
      const apiUrl = `${this.normalizeUrl(ghostUrl)}/ghost/api/admin/images/upload/`;
      agent = await createSafeWebhookHttpsAgent(apiUrl);

      const FormData = (await import('form-data')).default;
      const formData = new FormData();
      formData.append('file', imageBuffer, {
        contentType: 'image/jpeg',
        filename: fileName,
      });

      const response = await firstValueFrom(
        this.httpService.post<GhostImageUploadResponse>(apiUrl, formData, {
          headers: {
            Authorization: `Ghost ${token}`,
            ...formData.getHeaders(),
          },
          httpsAgent: agent,
          maxRedirects: 0,
          timeout: UPLOAD_HTTP_TIMEOUT_MS,
        }),
      );

      this.loggerService.log(`${url} success`, {
        imageUrl: response.data.images[0]?.url,
      });

      return response.data.images[0]?.url ?? '';
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    } finally {
      agent?.destroy();
    }
  }

  /**
   * Get site info from Ghost via the Admin API.
   */
  public async getSiteInfo(
    ghostUrl: string,
    apiKey: string,
  ): Promise<GhostSiteInfo> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    let agent: HttpsAgent | undefined;

    try {
      const token = this.generateToken(apiKey);
      const apiUrl = `${this.normalizeUrl(ghostUrl)}/ghost/api/admin/site/`;
      agent = await createSafeWebhookHttpsAgent(apiUrl);

      const response = await firstValueFrom(
        this.httpService.get<GhostSiteApiResponse>(apiUrl, {
          headers: {
            Authorization: `Ghost ${token}`,
          },
          httpsAgent: agent,
          maxRedirects: 0,
          // Connect waits on this call; a site that never answers must fail
          // as unreachable instead of holding the form open.
          timeout: PROVIDER_VERIFICATION_REQUEST_TIMEOUT_MS,
        }),
      );

      this.loggerService.log(`${url} success`, {
        siteTitle: response.data?.site?.title,
      });

      // A non-Ghost page answering 200 has no `site`; the caller refuses it.
      return response.data?.site;
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    } finally {
      agent?.destroy();
    }
  }

  /**
   * Get decrypted API key from a stored credential.
   */
  public async getCredentialApiKey(
    organizationId: string,
    brandId: string,
    credentialId?: string,
  ): Promise<{ apiKey: string; ghostUrl: string } | null> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const credential = await this.credentialsService.resolveBrandAccount({
        brandId,
        credentialId,
        // API-key platforms never flip `isConnected` through a refresh, and
        // the lookup this replaced never filtered on it either.
        isDisconnectedIncluded: true,
        organizationId,
        platform: CredentialPlatform.GHOST,
      });

      // The site URL is `externalId` (see GhostController.connect) — Ghost
      // has no public handle concept, so `externalHandle` is never
      // populated for it, and the handle-cleanup migration nulls any
      // legacy row that had it set to the same URL as `externalId`.
      if (!credential?.accessToken || !credential?.externalId) {
        return null;
      }

      return {
        apiKey: EncryptionUtil.decrypt(credential.accessToken),
        ghostUrl: credential.externalId,
      };
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  /**
   * Normalize a Ghost URL (strip trailing slashes, ensure https).
   */
  private normalizeUrl(ghostUrl: string): string {
    let normalized = trimTrailingCharacter(ghostUrl, '/');

    // The connect form keeps the scheme as typed, so `HTTPS://` counts too.
    if (!HTTP_SCHEME_PATTERN.test(normalized)) {
      normalized = `https://${normalized}`;
    }

    return normalized;
  }
}
