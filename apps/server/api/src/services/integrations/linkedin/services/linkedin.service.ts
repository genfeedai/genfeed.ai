import {
  type ConditionalCredentialWriter,
  SERVER_TOKENS,
  type ServerCredentialStore,
} from '@api/server.dependencies';
import type {
  ServerLinkedInTrend,
  ServerLinkedInTrendResolver,
} from '@api/services/integrations/linkedin/linkedin-trends.port';
import { createLinkedInDocumentPost } from '@api/services/integrations/linkedin/services/linkedin-document-upload.util';
import {
  createLinkedInLinkCardPost,
  createLinkedInMultiImagePost,
  createLinkedInReshare,
  type LinkedInReshareInput,
  putLinkedInMedia,
  uploadLinkedInImageAsset,
} from '@api/services/integrations/linkedin/services/linkedin-image-upload.util';
import {
  LINKEDIN_DM_NOT_IMPLEMENTED_REASON,
  LINKEDIN_DM_UNAVAILABLE_REASON,
} from '@api/services/integrations/linkedin/services/linkedin-inbox.constants';
import type {
  LinkedInCommentsResponse,
  LinkedInDirectMessageListing,
  LinkedInInboxComment,
} from '@api/services/integrations/linkedin/services/linkedin-inbox.types';
import {
  downloadLinkedInMedia,
  type LinkedInMediaSource,
} from '@api/services/integrations/linkedin/services/linkedin-media-download.util';
import { buildLinkedInAuthScopes } from '@api/services/integrations/linkedin/utils/linkedin-auth-scopes.util';
import {
  LINKEDIN_MESSAGING_SCOPES,
  type LinkedInCredential,
} from '@api/services/integrations/linkedin/utils/linkedin-credential.util';
import { toHttpServiceParams } from '@api/services/integrations/linkedin/utils/linkedin-http-params.util';
import { getSafeLinkedInOAuthErrorLog } from '@api/services/integrations/linkedin/utils/linkedin-oauth-error.util';
import { disconnectAfterRejectedLinkedInRefresh } from '@api/services/integrations/linkedin/utils/linkedin-refresh-disconnect.util';
import type { ProviderVerificationPage } from '@api/services/integrations/publishers/interfaces/publish-verification.interface';
import {
  PROVIDER_VERIFICATION_PAGE_SIZE,
  PROVIDER_VERIFICATION_REQUEST_TIMEOUT_MS,
} from '@api/services/integrations/publishers/publisher-verification.util';
import { parseLinkedInVerificationPage } from '@api/services/integrations/publishers/publisher-verification-pages.util';
import { CredentialPlatform } from '@genfeedai/contracts';
import {
  type ChannelTargetSettings,
  readChannelSettingString,
} from '@genfeedai/contracts/api-types/contracts';
import {
  buildGrantedScopesCredentialPatch,
  readOAuthTokenScopeField,
} from '@genfeedai/helpers';
import {
  getIntegrationProviderDefinition,
  IntegrationHttpClient,
} from '@genfeedai/integrations';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { HttpService } from '@nestjs/axios';
import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import { AuthClient } from 'linkedin-api-client';
import { firstValueFrom } from 'rxjs';
import {
  LinkedInAnalyticsService,
  type LinkedInMediaAnalytics,
} from './linkedin-analytics.service';

const LINKEDIN_PERSON_URN_PATTERN = /^urn:li:person:[A-Za-z0-9_-]+$/;
/** `urn:li:comment:(<post urn>,<comment id>)`; the group is the post URN. */
const LINKEDIN_COMMENT_URN_PATTERN =
  /^urn:li:comment:\((urn:li:[^,]+),[^)]+\)$/;

const LINKEDIN_PROVIDER = getIntegrationProviderDefinition('linkedin');

/**
 * LinkedIn's member-network visibility for this release.
 *
 * `PUBLIC` stays the fallback because it is what every share used before the
 * setting existed, so an unset value keeps the previous behaviour. The catalog
 * stays platform-neutral, so this is the only place the provider spelling is
 * decided.
 */
export function resolveLinkedInVisibility(
  settings: ChannelTargetSettings,
): string {
  const visibility = readChannelSettingString(settings, 'visibility');
  return visibility === 'CONNECTIONS' ? 'CONNECTIONS' : 'PUBLIC';
}

@Traced()
@Injectable()
export class LinkedInService {
  private readonly constructorName: string = String(this.constructor.name);
  private readonly apiBaseUrl =
    LINKEDIN_PROVIDER?.endpoints.apiBaseUrl ?? 'https://api.linkedin.com/v2';
  private authClient: AuthClient;
  private readonly analyticsService: LinkedInAnalyticsService;
  private readonly integrationHttpClient: IntegrationHttpClient;

  constructor(
    private readonly configService: ConfigService,
    @Inject(SERVER_TOKENS.credentials)
    private readonly credentialsService: ServerCredentialStore &
      ConditionalCredentialWriter,
    private readonly loggerService: LoggerService,
    private readonly httpService: HttpService,
    @Inject(SERVER_TOKENS.linkedInTrends)
    private readonly trendResolver: ServerLinkedInTrendResolver,
  ) {
    this.integrationHttpClient = new IntegrationHttpClient({
      fetch: (input, init) => this.fetchViaHttpService(input, init),
      logger: this.loggerService,
    });
    this.authClient = new AuthClient({
      clientId: this.configService.get('LINKEDIN_CLIENT_ID') as string,
      clientSecret: this.configService.get('LINKEDIN_CLIENT_SECRET') as string,
      redirectUrl: this.configService.get('LINKEDIN_REDIRECT_URI') as string,
    });
    this.analyticsService = new LinkedInAnalyticsService(
      this.httpService,
      this.loggerService,
      (organizationId, brandId, credentialId) =>
        this.refreshToken(organizationId, brandId, credentialId),
    );
  }

  private getApiUrl(path: string): string {
    return `${this.apiBaseUrl}/${path}`;
  }

  private async fetchViaHttpService(
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> {
    const parsedUrl = new URL(String(input));
    const url = `${parsedUrl.origin}${parsedUrl.pathname}`;
    const params = toHttpServiceParams(parsedUrl.searchParams);
    const options = {
      headers: init?.headers as Record<string, string> | undefined,
      params,
      ...(init?.signal ? { signal: init.signal } : {}),
      timeout: 30000,
    };
    const method = init?.method ?? 'GET';
    const response = await firstValueFrom(
      method === 'POST'
        ? this.httpService.post(url, init?.body ?? null, options)
        : method === 'PUT'
          ? this.httpService.put(url, init?.body, options)
          : this.httpService.get(url, options),
    );

    return new Response(JSON.stringify(response.data), {
      headers: { 'content-type': 'application/json' },
      status: response.status ?? 200,
    });
  }

  /** `isMemberAnalyticsRequested` also asks for the post statistics scope. */
  public generateAuthUrl(
    state: string,
    {
      isMemberAnalyticsRequested,
    }: { isMemberAnalyticsRequested?: boolean } = {},
  ): string {
    const clientId = this.configService.get('LINKEDIN_CLIENT_ID');
    const redirectUri = this.configService.get('LINKEDIN_REDIRECT_URI');

    if (
      typeof clientId !== 'string' ||
      clientId.trim() === '' ||
      typeof redirectUri !== 'string' ||
      redirectUri.trim() === ''
    ) {
      throw new HttpException(
        {
          detail:
            'The linkedin integration is missing its provider credentials on this server.',
          title: 'Integration not configured',
        },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    return this.authClient.generateMemberAuthorizationUrl(
      buildLinkedInAuthScopes(isMemberAnalyticsRequested),
      state,
    );
  }

  public async exchangeAuthCodeForAccessToken(code: string): Promise<{
    accessToken: string;
    expiresIn: number;
    scope?: unknown;
  }> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const tokenResponse =
        await this.authClient.exchangeAuthCodeForAccessToken(code);

      const scope = readOAuthTokenScopeField(tokenResponse);

      return {
        accessToken: tokenResponse.access_token,
        expiresIn: tokenResponse.expires_in,
        ...(scope === undefined ? {} : { scope }),
      };
    } catch (error: unknown) {
      this.loggerService.error(
        `${url} failed`,
        getSafeLinkedInOAuthErrorLog(error),
      );
      throw error;
    }
  }

  /**
   * @param credentialId - which connected LinkedIn account this runs as. A brand
   *   may hold several; without an id this falls back to its oldest one.
   */
  public async refreshToken(
    organizationId: string,
    brandId: string,
    credentialId?: string,
  ): Promise<LinkedInCredential> {
    const credentials = (await this.credentialsService.resolveBrandAccount({
      brandId,
      credentialId,
      // A failed refresh flips isConnected off; the retry still has to find it.
      isDisconnectedIncluded: true,
      organizationId,
      platform: CredentialPlatform.LINKEDIN,
    })) as LinkedInCredential | null;

    if (!credentials) {
      throw new Error('LinkedIn credential not found');
    }

    try {
      // LinkedIn OAuth 2.0 uses refresh tokens
      if (credentials.refreshToken) {
        // Decrypt the refresh token before use
        const decryptedRefreshToken = EncryptionUtil.decrypt(
          credentials.refreshToken,
        );

        const refreshResponse =
          await this.authClient.exchangeRefreshTokenForAccessToken(
            decryptedRefreshToken,
          );

        return await this.credentialsService.patch(credentials.id, {
          accessToken: refreshResponse.access_token,
          accessTokenExpiry: refreshResponse.expires_in
            ? new Date(Date.now() + refreshResponse.expires_in * 1000)
            : undefined,
          isConnected: true,
          isDeleted: false,
          refreshToken:
            refreshResponse.refresh_token || credentials.refreshToken,
          ...buildGrantedScopesCredentialPatch(
            readOAuthTokenScopeField(refreshResponse),
          ),
        });
      }

      // If no refresh token, return existing credentials
      return credentials;
    } catch (error: unknown) {
      this.loggerService.error('Refresh token failed', error);
      // Disconnects only when LinkedIn refused the grant, and not when a
      // concurrent refresh already stored a new token.
      const refreshed = await disconnectAfterRejectedLinkedInRefresh({
        brandId,
        credentials,
        error,
        organizationId,
        store: this.credentialsService,
      });
      if (refreshed) {
        return refreshed as LinkedInCredential;
      }
      throw error;
    }
  }

  public async getUserProfile(accessToken: string): Promise<{
    id: string;
    firstName: string;
    lastName: string;
    email: string;
    picture?: string;
  }> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const response = await this.integrationHttpClient.request<{
        email: string;
        family_name: string;
        given_name: string;
        picture?: string;
        sub: string;
      }>({
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
        provider: LINKEDIN_PROVIDER,
        timeoutMs: 30000,
        url: this.getApiUrl('userinfo'),
      });

      return {
        email: response.email,
        firstName: response.given_name,
        id: response.sub,
        lastName: response.family_name,
        ...(response.picture ? { picture: response.picture } : {}),
      };
    } catch (error: unknown) {
      this.loggerService.error(
        `${url} failed`,
        getSafeLinkedInOAuthErrorLog(error),
      );
      throw error;
    }
  }

  /**
   * @param credentialId - which connected LinkedIn account this runs as. A brand
   *   may hold several; without an id this falls back to its oldest one.
   */
  public async uploadImage(
    organizationId: string,
    brandId: string,
    imageUrl: string,
    caption: string,
    settings: ChannelTargetSettings = {},
    credentialId?: string,
    mediaSource: LinkedInMediaSource = 'external',
  ): Promise<unknown> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const { accessToken: decryptedAccessToken, authorUrn: personURN } =
        await this.resolveMemberAuth(organizationId, brandId, credentialId);

      // Steps 1 and 2: register the asset, then upload the bytes
      const assetId = await uploadLinkedInImageAsset(
        this.uploadContext(),
        decryptedAccessToken,
        personURN,
        imageUrl,
        mediaSource,
      );

      // Step 3: Create share with image
      const shareResponse = await firstValueFrom(
        this.httpService.post(
          'https://api.linkedin.com/v2/ugcPosts',
          {
            author: personURN,
            lifecycleState: 'PUBLISHED',
            specificContent: {
              'com.linkedin.ugc.ShareContent': {
                media: [
                  {
                    description: {
                      text: caption,
                    },
                    media: assetId,
                    status: 'READY',
                  },
                ],
                shareCommentary: {
                  text: caption,
                },
                shareMediaCategory: 'IMAGE',
              },
            },
            visibility: {
              'com.linkedin.ugc.MemberNetworkVisibility':
                resolveLinkedInVisibility(settings),
            },
          },
          {
            headers: {
              Authorization: `Bearer ${decryptedAccessToken}`,
              'Content-Type': 'application/json',
            },
          },
        ),
      );

      this.loggerService.log(`${url} success`, shareResponse.data);
      return shareResponse.data;
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  /**
   * Publish one post holding several images, in the order given (2 to 20),
   * through the versioned Images and Posts APIs.
   *
   * @param credentialId - which connected LinkedIn account this runs as. A brand
   *   may hold several; without an id this falls back to its oldest one.
   */
  public async uploadImages(
    organizationId: string,
    brandId: string,
    imageUrls: readonly string[],
    caption: string,
    settings: ChannelTargetSettings = {},
    credentialId?: string,
    mediaSource: LinkedInMediaSource = 'external',
  ): Promise<{ id: string | null }> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const { accessToken, authorUrn } = await this.resolveMemberAuth(
        organizationId,
        brandId,
        credentialId,
      );
      const id = await createLinkedInMultiImagePost(this.uploadContext(), {
        accessToken,
        authorUrn,
        caption,
        imageUrls,
        mediaSource,
        visibility: resolveLinkedInVisibility(settings),
      });
      this.loggerService.log(`${url} success`, { id });
      return { id };
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  /** Reshare a live LinkedIn post with commentary; resolves with the new URN, or null. */
  public createReshare(input: LinkedInReshareInput): Promise<string | null> {
    return createLinkedInReshare(this.httpService, input, (org, brand, id) =>
      this.resolveMemberAuth(org, brand, id),
    );
  }

  /**
   * Publish one PDF as a document post (swipeable pages) through the
   * versioned Documents and Posts APIs. Errors reach the publisher, which logs.
   *
   * @param credentialId - which connected LinkedIn account this runs as.
   */
  public async uploadDocument(
    organizationId: string,
    brandId: string,
    document: { caption: string; title?: string; url: string },
    settings: ChannelTargetSettings = {},
    credentialId?: string,
    mediaSource: LinkedInMediaSource = 'external',
  ): Promise<{ id: string | null }> {
    const { accessToken, authorUrn } = await this.resolveMemberAuth(
      organizationId,
      brandId,
      credentialId,
    );
    const id = await createLinkedInDocumentPost(this.uploadContext(), {
      accessToken,
      authorUrn,
      caption: document.caption,
      documentUrl: document.url,
      mediaSource,
      title: document.title,
      visibility: resolveLinkedInVisibility(settings),
    });
    return { id };
  }

  /** The decrypted access token and member URN of the account a call runs as. */
  private async resolveMemberAuth(
    organizationId: string,
    brandId: string,
    credentialId?: string,
  ): Promise<{ accessToken: string; authorUrn: string }> {
    const credential = await this.refreshToken(
      organizationId,
      brandId,
      credentialId,
    );
    if (!credential?.accessToken) {
      throw new Error('LinkedIn credential not found or invalid');
    }
    const accessToken = EncryptionUtil.decrypt(credential.accessToken);
    const userInfo = await this.getUserProfile(accessToken);
    return { accessToken, authorUrn: `urn:li:person:${userInfo.id}` };
  }

  private uploadContext() {
    return {
      httpService: this.httpService,
      ingredientsEndpoint: this.configService.ingredientsEndpoint,
    };
  }

  /**
   * @param credentialId - which connected LinkedIn account this runs as. A brand
   *   may hold several; without an id this falls back to its oldest one.
   */
  public async listPublishVerificationPage(
    organizationId: string,
    brandId: string,
    credentialId: string,
    expectedExternalId: string | null,
    cursor?: string,
  ): Promise<ProviderVerificationPage> {
    const credential = await this.credentialsService.resolveBrandAccount({
      organizationId,
      brandId,
      credentialId,
      platform: CredentialPlatform.LINKEDIN,
    });
    if (
      !credential?.accessToken ||
      !credential.externalId ||
      credential.externalId !== expectedExternalId
    )
      throw new Error('LinkedIn verification account unavailable or changed');
    const token = EncryptionUtil.decrypt(credential.accessToken);
    const author = credential.externalId.startsWith('urn:li:person:')
      ? credential.externalId
      : `urn:li:person:${credential.externalId}`;
    if (!LINKEDIN_PERSON_URN_PATTERN.test(author))
      throw new Error('LinkedIn verification member identity unavailable');
    const response = await firstValueFrom(
      this.httpService.get<unknown>(this.getApiUrl('ugcPosts'), {
        headers: {
          Authorization: `Bearer ${token}`,
          'X-Restli-Protocol-Version': '2.0.0',
        },
        params: {
          authors: `List(${author})`,
          count: PROVIDER_VERIFICATION_PAGE_SIZE,
          q: 'authors',
          start: cursor ? Number(cursor) : 0,
        },
        timeout: PROVIDER_VERIFICATION_REQUEST_TIMEOUT_MS,
        maxRedirects: 0,
      }),
    );
    const page = parseLinkedInVerificationPage(response.data, author);
    const raw = response.data as { paging?: { start?: number } };
    if (raw.paging?.start !== (cursor ? Number(cursor) : 0))
      throw new Error('LinkedIn verification cursor was not honored');
    return page;
  }

  public async createTextPost(
    organizationId: string,
    brandId: string,
    text: string,
    settings: ChannelTargetSettings = {},
    credentialId?: string,
  ): Promise<unknown> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const { accessToken, authorUrn } = await this.resolveMemberAuth(
        organizationId,
        brandId,
        credentialId,
      );

      // The Posts API does not scrape links: a link gets a card built here.
      const cardId = await createLinkedInLinkCardPost(this.uploadContext(), {
        accessToken,
        authorUrn,
        caption: text,
        visibility: resolveLinkedInVisibility(settings),
      });
      if (cardId) {
        return { id: cardId };
      }

      const shareResponse = await this.integrationHttpClient.request<unknown>({
        body: {
          author: authorUrn,
          lifecycleState: 'PUBLISHED',
          specificContent: {
            'com.linkedin.ugc.ShareContent': {
              shareCommentary: {
                text,
              },
              shareMediaCategory: 'NONE',
            },
          },
          visibility: {
            'com.linkedin.ugc.MemberNetworkVisibility':
              resolveLinkedInVisibility(settings),
          },
        },
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
        method: 'POST',
        provider: LINKEDIN_PROVIDER,
        timeoutMs: 30000,
        url: this.getApiUrl('ugcPosts'),
      });

      this.loggerService.log(`${url} success`, shareResponse);
      return shareResponse;
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  /**
   * @param credentialId - which connected LinkedIn account this runs as. A brand
   *   may hold several; without an id this falls back to its oldest one.
   */
  public async uploadVideo(
    organizationId: string,
    brandId: string,
    videoUrl: string,
    caption: string,
    settings: ChannelTargetSettings = {},
    credentialId?: string,
    mediaSource: LinkedInMediaSource = 'external',
  ): Promise<unknown> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const credential = await this.refreshToken(
        organizationId,
        brandId,
        credentialId,
      );

      if (!credential?.accessToken) {
        throw new Error('LinkedIn credential not found or invalid');
      }

      // Decrypt access token before use
      const decryptedAccessToken = EncryptionUtil.decrypt(
        credential.accessToken,
      );

      const userInfo = await this.getUserProfile(decryptedAccessToken);
      const personURN = `urn:li:person:${userInfo.id}`;

      // Step 1: Register video upload
      const registerResponse = await firstValueFrom(
        this.httpService.post(
          'https://api.linkedin.com/v2/assets?action=registerUpload',
          {
            registerUploadRequest: {
              owner: personURN,
              recipes: ['urn:li:digitalmediaRecipe:feedshare-video'],
              serviceRelationships: [
                {
                  identifier: 'urn:li:userGeneratedContent',
                  relationshipType: 'OWNER',
                },
              ],
            },
          },
          {
            headers: {
              Authorization: `Bearer ${decryptedAccessToken}`,
              'Content-Type': 'application/json',
            },
          },
        ),
      );

      const assetId = registerResponse.data.value.asset;
      const uploadUrl =
        registerResponse.data.value.uploadMechanism[
          'com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest'
        ].uploadUrl;

      // Step 2: Upload video
      const video = await downloadLinkedInMedia(
        videoUrl,
        'video',
        this.configService.ingredientsEndpoint,
        mediaSource,
      );

      await putLinkedInMedia(
        this.httpService,
        uploadUrl,
        video,
        `Bearer ${decryptedAccessToken}`,
      );

      // Step 3: Create share with video
      const shareResponse = await firstValueFrom(
        this.httpService.post(
          'https://api.linkedin.com/v2/ugcPosts',
          {
            author: personURN,
            lifecycleState: 'PUBLISHED',
            specificContent: {
              'com.linkedin.ugc.ShareContent': {
                media: [
                  {
                    description: {
                      text: caption,
                    },
                    media: assetId,
                    status: 'READY',
                  },
                ],
                shareCommentary: {
                  text: caption,
                },
                shareMediaCategory: 'VIDEO',
              },
            },
            visibility: {
              'com.linkedin.ugc.MemberNetworkVisibility':
                resolveLinkedInVisibility(settings),
            },
          },
          {
            headers: {
              Authorization: `Bearer ${decryptedAccessToken}`,
              'Content-Type': 'application/json',
            },
          },
        ),
      );

      this.loggerService.log(`${url} success`, shareResponse.data);
      return shareResponse.data;
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  /** LinkedIn has no public trend endpoint; delegate to the API-owned resolver. */
  public async getTrends(
    organizationId?: string,
    brandId?: string,
  ): Promise<ServerLinkedInTrend[]> {
    return this.trendResolver.resolve(organizationId, brandId);
  }

  /**
   * List comments on one published LinkedIn share/UGC post.
   * Replies keep the top-level comment id as their thread id.
   * @param credentialId - which connected LinkedIn account this runs as. A brand
   *   may hold several; without an id this falls back to its oldest one.
   */
  public async listPostComments(
    organizationId: string,
    brandId: string,
    postUrn: string,
    options: { limit?: number; start?: number } = {},
    credentialId?: string,
  ): Promise<LinkedInInboxComment[]> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const credential = await this.refreshToken(
        organizationId,
        brandId,
        credentialId,
      );
      if (!credential?.accessToken) {
        throw new Error('LinkedIn credential not found or invalid');
      }

      const decryptedAccessToken = EncryptionUtil.decrypt(
        credential.accessToken,
      );
      const count = Math.min(Math.max(options.limit ?? 25, 1), 100);
      const start = Math.max(options.start ?? 0, 0);

      const response = await firstValueFrom(
        this.httpService.get<LinkedInCommentsResponse>(
          `https://api.linkedin.com/v2/socialActions/${encodeURIComponent(postUrn)}/comments`,
          {
            headers: {
              Authorization: `Bearer ${decryptedAccessToken}`,
              'X-Restli-Protocol-Version': '2.0.0',
            },
            params: { count, start },
            timeout: 30000,
          },
        ),
      );

      const comments = (response.data.elements ?? []).flatMap((element) => {
        const commentId = element.id ?? element.$URN;
        const text = element.message?.text;
        if (!commentId || !text) {
          return [];
        }

        const createdAt =
          typeof element.created?.time === 'number'
            ? new Date(element.created.time)
            : new Date();

        return [
          {
            authorExternalId: element.actor,
            commentId,
            createdAt: Number.isNaN(createdAt.getTime())
              ? new Date()
              : createdAt,
            replyToUrn:
              element.parentComment ?? this.readCommentUrn(element, commentId),
            text,
            threadId: element.parentComment ?? commentId,
          } satisfies LinkedInInboxComment,
        ];
      });

      this.loggerService.log(`${url} succeeded`, {
        count: comments.length,
        postUrn,
        start,
      });

      return comments;
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  /**
   * Reply to a comment on a LinkedIn post, as the connected member.
   * LinkedIn files the reply under its parent comment: the call targets that
   * comment and names the activity it sits on, which the comment URN carries.
   * @param commentUrn - the parent comment, `urn:li:comment:(<activity>,<id>)`.
   * @param credentialId - which connected LinkedIn account this runs as. A brand
   *   may hold several; without an id this falls back to its oldest one.
   */
  public async replyToComment(
    organizationId: string,
    brandId: string,
    commentUrn: string,
    text: string,
    credentialId?: string,
  ): Promise<{ commentId: string }> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const postUrn = LINKEDIN_COMMENT_URN_PATTERN.exec(commentUrn)?.[1];
      if (!postUrn) {
        throw new Error(`Not a LinkedIn comment URN: ${commentUrn}`);
      }

      const { accessToken, authorUrn } = await this.resolveMemberAuth(
        organizationId,
        brandId,
        credentialId,
      );

      const response = await firstValueFrom(
        this.httpService.post<{
          $URN?: string;
          commentUrn?: string;
          id?: string;
        }>(
          `https://api.linkedin.com/v2/socialActions/${encodeURIComponent(commentUrn)}/comments`,
          {
            actor: authorUrn,
            message: { text },
            object: postUrn,
            parentComment: commentUrn,
          },
          {
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
              'X-Restli-Protocol-Version': '2.0.0',
            },
            timeout: 30000,
          },
        ),
      );

      const commentId =
        response.data?.commentUrn ?? response.data?.$URN ?? response.data?.id;
      if (!commentId) {
        throw new Error('LinkedIn did not return the posted reply id');
      }

      this.loggerService.log(`${url} succeeded`, { commentId, commentUrn });
      return { commentId };
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  /**
   * The comment's full URN. Responses carry it as `commentUrn` or `$URN`;
   * without either it is built from the activity the comment sits on.
   */
  private readCommentUrn(
    element: NonNullable<LinkedInCommentsResponse['elements']>[number],
    commentId: string,
  ): string | undefined {
    const urn = element.commentUrn ?? element.$URN;
    if (urn?.startsWith('urn:li:comment:')) return urn;
    if (commentId.startsWith('urn:li:comment:')) return commentId;
    if (element.object?.startsWith('urn:li:activity:') && element.id) {
      return `urn:li:comment:(${element.object},${element.id})`;
    }
    return undefined;
  }

  /**
   * LinkedIn member messaging is a partner API. The connected-account OAuth
   * path only requests `w_member_social`, so DMs stay closed unless a later
   * grant adds a mailbox scope.
   * @param credentialId - which connected LinkedIn account this runs as. A brand
   *   may hold several; without an id this falls back to its oldest one.
   */
  public async listDirectMessages(
    organizationId: string,
    brandId: string,
    credentialId?: string,
  ): Promise<LinkedInDirectMessageListing> {
    const credential = await this.credentialsService.resolveBrandAccount({
      brandId,
      credentialId,
      isDisconnectedIncluded: true,
      organizationId,
      platform: CredentialPlatform.LINKEDIN,
    });

    const grantedScopes = credential?.grantedScopes ?? [];
    const isPermitted = grantedScopes.some((scope) =>
      LINKEDIN_MESSAGING_SCOPES.has(scope),
    );

    if (!isPermitted) {
      return {
        isPermitted: false,
        reason: LINKEDIN_DM_UNAVAILABLE_REASON,
        threads: [],
      };
    }

    // Mailbox scope is granted, but the partner messaging API is not wired.
    // Report unavailable so a granted scope is never a successful empty inbox.
    return {
      isImplemented: false,
      isPermitted: true,
      reason: LINKEDIN_DM_NOT_IMPLEMENTED_REASON,
      threads: [],
    };
  }

  /**
   * Post a comment on a LinkedIn post
   * @param organizationId The organization ID
   * @param brandId The brand ID
   * @param postUrn The LinkedIn post URN (e.g., urn:li:share:123456789)
   * @param text The comment text
   * @param options.imageUrl Image attached to the comment. LinkedIn accepts a
   *   single image on this endpoint and no video, so callers drop other media
   *   upstream.
   * @returns The comment URN
   * @param credentialId - which connected LinkedIn account this runs as. A brand
   *   may hold several; without an id this falls back to its oldest one.
   */
  public async postComment(
    organizationId: string,
    brandId: string,
    postUrn: string,
    text: string,
    credentialId?: string,
    options: { imageUrl?: string } = {},
    mediaSource: LinkedInMediaSource = 'external',
  ): Promise<{ commentId: string }> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const credential = await this.refreshToken(
        organizationId,
        brandId,
        credentialId,
      );

      if (!credential?.accessToken) {
        throw new Error('LinkedIn credential not found or invalid');
      }

      // Decrypt access token before use
      const decryptedAccessToken = EncryptionUtil.decrypt(
        credential.accessToken,
      );

      const userInfo = await this.getUserProfile(decryptedAccessToken);
      const personURN = `urn:li:person:${userInfo.id}`;

      // A comment attachment references an uploaded asset, the same way a
      // feed share does. Comments take one image; LinkedIn has no video
      // attachment on this endpoint.
      const commentAssetId = options.imageUrl
        ? await uploadLinkedInImageAsset(
            this.uploadContext(),
            decryptedAccessToken,
            personURN,
            options.imageUrl,
            mediaSource,
          )
        : undefined;

      // LinkedIn Comments API
      const response = await firstValueFrom(
        this.httpService.post(
          `https://api.linkedin.com/v2/socialActions/${encodeURIComponent(postUrn)}/comments`,
          {
            actor: personURN,
            message: {
              text,
            },
            ...(commentAssetId
              ? { content: [{ entity: { digitalmediaAsset: commentAssetId } }] }
              : {}),
          },
          {
            headers: {
              Authorization: `Bearer ${decryptedAccessToken}`,
              'Content-Type': 'application/json',
              'X-Restli-Protocol-Version': '2.0.0',
            },
          },
        ),
      );

      this.loggerService.log(`${url} succeeded`, response.data);

      // Extract comment ID from response
      const commentId = response.data?.id || response.data?.$URN;

      return { commentId };
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  /**
   * Get analytics for LinkedIn media (posts, images, videos, articles)
   * @param organizationId The organization ID
   * @param brandId The brand ID
   * @param shareId The LinkedIn share/post ID (URN format)
   * @returns Analytics data including views, likes, comments, shares, impressions
   * @param credentialId - which connected LinkedIn account this runs as. A brand
   *   may hold several; without an id this falls back to its oldest one.
   */
  public async getMediaAnalytics(
    organizationId: string,
    brandId: string,
    shareId: string,
    credentialId?: string,
  ): Promise<LinkedInMediaAnalytics> {
    return this.analyticsService.getMediaAnalytics(
      organizationId,
      brandId,
      shareId,
      credentialId,
    );
  }
}
