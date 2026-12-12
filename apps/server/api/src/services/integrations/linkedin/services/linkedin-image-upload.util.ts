import { UPLOAD_HTTP_TIMEOUT_MS } from '@api/constants/http-timeout.constant';
import {
  extractLinkedInArticleUrl,
  resolveLinkedInLinkPreview,
} from '@api/services/integrations/linkedin/services/linkedin-link-preview.util';
import {
  downloadLinkedInMedia,
  type LinkedInMediaSource,
} from '@api/services/integrations/linkedin/services/linkedin-media-download.util';
import { traced } from '@libs/tracing/traced';
import type { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';

const LINKEDIN_RESERVED_CHARS_PATTERN = /[\\|{}[\]()<>*_~]/g;

/**
 * Version header of the versioned `/rest` APIs (Images and Posts), which carry
 * multi-image posts. Versions are supported for about a year, so bump this
 * when LinkedIn sunsets it.
 */
export const LINKEDIN_REST_VERSION = '202610';
export const LINKEDIN_REST_BASE_URL = 'https://api.linkedin.com/rest';
/** A multi-image post takes 2 to 20 images (Posts API, multiImage). */
export const LINKEDIN_MULTI_IMAGE_LIMITS = { max: 20, min: 2 } as const;

export interface LinkedInUploadContext {
  httpService: HttpService;
  ingredientsEndpoint: string;
}

/** PUT media bytes to a LinkedIn upload URL, with the long upload timeout. */
export const putLinkedInMedia = traced(
  'putLinkedInMedia',
  async (
    httpService: HttpService,
    uploadUrl: string,
    body: Buffer,
    authorization: string,
  ): Promise<void> => {
    await firstValueFrom(
      httpService.put(uploadUrl, body, {
        headers: {
          Authorization: authorization,
          'Content-Type': 'application/octet-stream',
        },
        timeout: UPLOAD_HTTP_TIMEOUT_MS,
      }),
    );
  },
);

/**
 * Register a digital media asset and upload the image bytes behind it.
 *
 * Shared by feed shares and comment attachments: both reference the same
 * `urn:li:digitalmediaAsset` once the upload completes.
 */
export async function uploadLinkedInImageAsset(
  { httpService, ingredientsEndpoint }: LinkedInUploadContext,
  accessToken: string,
  ownerUrn: string,
  imageUrl: string,
  mediaSource: LinkedInMediaSource,
): Promise<string> {
  const registerResponse = await firstValueFrom(
    httpService.post(
      'https://api.linkedin.com/v2/assets?action=registerUpload',
      {
        registerUploadRequest: {
          owner: ownerUrn,
          recipes: ['urn:li:digitalmediaRecipe:feedshare-image'],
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
          Authorization: `Bearer ${accessToken}`,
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

  const image = await downloadLinkedInMedia(
    imageUrl,
    'image',
    ingredientsEndpoint,
    mediaSource,
  );

  await putLinkedInMedia(
    httpService,
    uploadUrl,
    image,
    `Bearer ${accessToken}`,
  );

  return assetId;
}

/** Upload one image through the versioned Images API and return its URN. */
async function uploadLinkedInRestImage(
  { httpService, ingredientsEndpoint }: LinkedInUploadContext,
  headers: Record<string, string>,
  ownerUrn: string,
  imageUrl: string,
  mediaSource: LinkedInMediaSource,
): Promise<string> {
  const initialized = await firstValueFrom(
    httpService.post(
      `${LINKEDIN_REST_BASE_URL}/images?action=initializeUpload`,
      { initializeUploadRequest: { owner: ownerUrn } },
      { headers },
    ),
  );

  const uploadUrl: unknown = initialized.data?.value?.uploadUrl;
  const imageUrn: unknown = initialized.data?.value?.image;
  if (typeof uploadUrl !== 'string' || typeof imageUrn !== 'string') {
    throw new Error('LinkedIn did not return an image upload target');
  }

  const image = await downloadLinkedInMedia(
    imageUrl,
    'image',
    ingredientsEndpoint,
    mediaSource,
  );

  await putLinkedInMedia(httpService, uploadUrl, image, headers.Authorization);

  return imageUrn;
}

/**
 * The Posts API reads `commentary` as "little text", where these characters are
 * reserved and cut the text short unless they carry a backslash. `#` and `@`
 * stay literal so hashtags in a caption keep working.
 */
export function escapeLinkedInCommentary(caption: string): string {
  return caption.replace(
    LINKEDIN_RESERVED_CHARS_PATTERN,
    (character) => `\\${character}`,
  );
}

/**
 * Publish one post holding several images, in the order given. Multi-image
 * posts exist only on the versioned Posts API, which takes `urn:li:image` ids
 * from the Images API, so this does not share the legacy asset upload.
 * Resolves with the new post's URN, or null when LinkedIn returned none.
 */
export async function createLinkedInMultiImagePost(
  context: LinkedInUploadContext,
  params: {
    accessToken: string;
    authorUrn: string;
    caption: string;
    imageUrls: readonly string[];
    mediaSource: LinkedInMediaSource;
    visibility: string;
  },
): Promise<string | null> {
  const { accessToken, authorUrn, caption, imageUrls, mediaSource } = params;
  if (
    imageUrls.length < LINKEDIN_MULTI_IMAGE_LIMITS.min ||
    imageUrls.length > LINKEDIN_MULTI_IMAGE_LIMITS.max
  ) {
    throw new Error(
      `LinkedIn multi-image posts take ${LINKEDIN_MULTI_IMAGE_LIMITS.min} to ${LINKEDIN_MULTI_IMAGE_LIMITS.max} images`,
    );
  }

  const headers = {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
    'Linkedin-Version': LINKEDIN_REST_VERSION,
    'X-Restli-Protocol-Version': '2.0.0',
  };

  // One at a time: the post lists the images in this order, and a failed
  // upload should stop before more bytes are sent.
  const imageUrns: string[] = [];
  for (const imageUrl of imageUrls) {
    imageUrns.push(
      await uploadLinkedInRestImage(
        context,
        headers,
        authorUrn,
        imageUrl,
        mediaSource,
      ),
    );
  }

  const response = await firstValueFrom(
    context.httpService.post(
      `${LINKEDIN_REST_BASE_URL}/posts`,
      {
        author: authorUrn,
        commentary: escapeLinkedInCommentary(caption),
        content: { multiImage: { images: imageUrns.map((id) => ({ id })) } },
        distribution: {
          feedDistribution: 'MAIN_FEED',
          targetEntities: [],
          thirdPartyDistributionChannels: [],
        },
        isReshareDisabledByAuthor: false,
        lifecycleState: 'PUBLISHED',
        visibility: params.visibility,
      },
      { headers },
    ),
  );

  // The Posts API answers 201 with the new post's URN in a header.
  const rawId: unknown = response.headers?.['x-restli-id'];
  return typeof rawId === 'string' && rawId.length > 0 ? rawId : null;
}

/** What a LinkedIn reshare needs; the account's auth is resolved by the caller. */
export interface LinkedInReshareInput {
  brandId: string;
  commentary: string;
  credentialId?: string;
  organizationId: string;
  parentUrn: string;
  visibility: string;
}

/**
 * Reshare a live post with commentary (Posts API, `reshareContext.parent`).
 * `parentUrn` is the `urn:li:share:` or `urn:li:ugcPost:` of the post being
 * reshared. LinkedIn refuses it when the author turned resharing off.
 * Resolves with the new post's URN, or null when LinkedIn returned none.
 */
export const createLinkedInReshare = traced(
  'createLinkedInReshare',
  async (
    httpService: HttpService,
    params: LinkedInReshareInput,
    resolveAuth: (
      organizationId: string,
      brandId: string,
      credentialId?: string,
    ) => Promise<{ accessToken: string; authorUrn: string }>,
  ): Promise<string | null> => {
    const auth = await resolveAuth(
      params.organizationId,
      params.brandId,
      params.credentialId,
    );
    const response = await firstValueFrom(
      httpService.post(
        `${LINKEDIN_REST_BASE_URL}/posts`,
        {
          author: auth.authorUrn,
          commentary: escapeLinkedInCommentary(params.commentary),
          distribution: {
            feedDistribution: 'MAIN_FEED',
            targetEntities: [],
            thirdPartyDistributionChannels: [],
          },
          isReshareDisabledByAuthor: false,
          lifecycleState: 'PUBLISHED',
          reshareContext: { parent: params.parentUrn },
          visibility: params.visibility,
        },
        {
          headers: {
            Authorization: `Bearer ${auth.accessToken}`,
            'Content-Type': 'application/json',
            'Linkedin-Version': LINKEDIN_REST_VERSION,
            'X-Restli-Protocol-Version': '2.0.0',
          },
        },
      ),
    );

    // The Posts API answers 201 with the new post's URN in a header.
    const rawId: unknown = response.headers?.['x-restli-id'];
    return typeof rawId === 'string' && rawId.length > 0 ? rawId : null;
  },
);

/**
 * Replace the text of a published post (Posts API partial update). Only the
 * commentary changes; media, visibility and distribution stay as published.
 * The post URN may be a `urn:li:share:` or a `urn:li:ugcPost:` one. LinkedIn
 * answers 204 on success.
 */
export const updateLinkedInPostCommentary = traced(
  'updateLinkedInPostCommentary',
  async (
    httpService: HttpService,
    params: { accessToken: string; commentary: string; postUrn: string },
  ): Promise<void> => {
    await firstValueFrom(
      httpService.post(
        `${LINKEDIN_REST_BASE_URL}/posts/${encodeURIComponent(params.postUrn)}`,
        {
          patch: {
            $set: { commentary: escapeLinkedInCommentary(params.commentary) },
          },
        },
        {
          headers: {
            Authorization: `Bearer ${params.accessToken}`,
            'Content-Type': 'application/json',
            'Linkedin-Version': LINKEDIN_REST_VERSION,
            'X-RestLi-Method': 'PARTIAL_UPDATE',
            'X-Restli-Protocol-Version': '2.0.0',
          },
        },
      ),
    );
  },
);

/**
 * Publish a text post with a link card. The Posts API does not scrape links, so
 * a bare link in `commentary` shows no preview: the card's source, title,
 * description and thumbnail all have to be sent. The thumbnail is uploaded
 * through the Images API first and is left out when `thumbnailUrl` is null.
 * Resolves with the new post's URN, or null when LinkedIn returned none.
 */
async function createLinkedInArticlePost(
  context: LinkedInUploadContext,
  params: {
    accessToken: string;
    authorUrn: string;
    caption: string;
    description: string | null;
    mediaSource: LinkedInMediaSource;
    source: string;
    /** Open Graph image of the linked page; the card goes out without it when null or unusable. */
    thumbnailUrl: string | null;
    title: string;
    visibility: string;
  },
): Promise<string | null> {
  const headers = {
    Authorization: `Bearer ${params.accessToken}`,
    'Content-Type': 'application/json',
    'Linkedin-Version': LINKEDIN_REST_VERSION,
    'X-Restli-Protocol-Version': '2.0.0',
  };

  // A thumbnail that cannot be fetched or uploaded costs the card its picture,
  // not the post: nothing has been published yet, so the card goes out without.
  let thumbnail: string | null = null;
  if (params.thumbnailUrl) {
    try {
      thumbnail = await uploadLinkedInRestImage(
        context,
        headers,
        params.authorUrn,
        params.thumbnailUrl,
        params.mediaSource,
      );
    } catch {
      thumbnail = null;
    }
  }

  const response = await firstValueFrom(
    context.httpService.post(
      `${LINKEDIN_REST_BASE_URL}/posts`,
      {
        author: params.authorUrn,
        commentary: escapeLinkedInCommentary(params.caption),
        content: {
          article: {
            source: params.source,
            title: params.title,
            ...(params.description ? { description: params.description } : {}),
            ...(thumbnail ? { thumbnail } : {}),
          },
        },
        distribution: {
          feedDistribution: 'MAIN_FEED',
          targetEntities: [],
          thirdPartyDistributionChannels: [],
        },
        isReshareDisabledByAuthor: false,
        lifecycleState: 'PUBLISHED',
        visibility: params.visibility,
      },
      { headers },
    ),
  );

  const rawId: unknown = response.headers?.['x-restli-id'];
  return typeof rawId === 'string' && rawId.length > 0 ? rawId : null;
}

/**
 * Publish a text post as a link card when its text holds a link whose page can
 * be read. Resolves null, with nothing published, when there is no link or no
 * card to build, so the caller posts the text alone.
 */
export const createLinkedInLinkCardPost = traced(
  'createLinkedInLinkCardPost',
  async (
    context: LinkedInUploadContext,
    params: {
      accessToken: string;
      authorUrn: string;
      caption: string;
      visibility: string;
    },
  ): Promise<string | null> => {
    const articleUrl = extractLinkedInArticleUrl(params.caption);
    const preview = articleUrl
      ? await resolveLinkedInLinkPreview(articleUrl)
      : null;
    if (!preview) {
      return null;
    }
    return createLinkedInArticlePost(context, {
      ...params,
      description: preview.description,
      mediaSource: 'external',
      source: preview.url,
      thumbnailUrl: preview.imageUrl,
      title: preview.title,
    });
  },
);
