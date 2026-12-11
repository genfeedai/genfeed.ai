import {
  escapeLinkedInCommentary,
  LINKEDIN_REST_BASE_URL,
  LINKEDIN_REST_VERSION,
  type LinkedInUploadContext,
  putLinkedInMedia,
} from '@api/services/integrations/linkedin/services/linkedin-image-upload.util';
import {
  downloadLinkedInMedia,
  type LinkedInMediaSource,
} from '@api/services/integrations/linkedin/services/linkedin-media-download.util';
import { traced } from '@libs/tracing/traced';
import { firstValueFrom } from 'rxjs';

/** Every PDF starts with this marker. */
const PDF_SIGNATURE = '%PDF-';
const DEFAULT_DOCUMENT_TITLE = 'Document';

/** LinkedIn shows the document title on the post; keep it short and one line. */
function resolveDocumentTitle(title: string | undefined): string {
  const cleaned = (title ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
  return cleaned || DEFAULT_DOCUMENT_TITLE;
}

/**
 * Publish a document post: one PDF shown as swipeable pages. The Documents API
 * registers the upload, the bytes go to the returned URL, and the Posts API
 * carries the document as `content.media`. The author may be a member or an
 * organization; this connection posts as the member.
 * Resolves with the new post's URN, or null when LinkedIn returned none.
 */
export const createLinkedInDocumentPost = traced(
  'createLinkedInDocumentPost',
  async (
    context: LinkedInUploadContext,
    params: {
      accessToken: string;
      authorUrn: string;
      caption: string;
      documentUrl: string;
      mediaSource: LinkedInMediaSource;
      title?: string;
      visibility: string;
    },
  ): Promise<string | null> => {
    const headers = {
      Authorization: `Bearer ${params.accessToken}`,
      'Content-Type': 'application/json',
      'Linkedin-Version': LINKEDIN_REST_VERSION,
      'X-Restli-Protocol-Version': '2.0.0',
    };

    // Fetch and check the bytes before registering anything with LinkedIn, so a
    // file that is not a PDF costs no upload slot.
    const document = await downloadLinkedInMedia(
      params.documentUrl,
      'document',
      context.ingredientsEndpoint,
      params.mediaSource,
    );
    if (
      document.subarray(0, PDF_SIGNATURE.length).toString('latin1') !==
      PDF_SIGNATURE
    ) {
      throw new Error('LinkedIn document posts take a PDF file');
    }

    const initialized = await firstValueFrom(
      context.httpService.post(
        `${LINKEDIN_REST_BASE_URL}/documents?action=initializeUpload`,
        { initializeUploadRequest: { owner: params.authorUrn } },
        { headers },
      ),
    );
    const uploadUrl: unknown = initialized.data?.value?.uploadUrl;
    const documentUrn: unknown = initialized.data?.value?.document;
    if (typeof uploadUrl !== 'string' || typeof documentUrn !== 'string') {
      throw new Error('LinkedIn did not return a document upload target');
    }

    await putLinkedInMedia(
      context.httpService,
      uploadUrl,
      document,
      headers.Authorization,
    );

    const response = await firstValueFrom(
      context.httpService.post(
        `${LINKEDIN_REST_BASE_URL}/posts`,
        {
          author: params.authorUrn,
          commentary: escapeLinkedInCommentary(params.caption),
          content: {
            media: {
              id: documentUrn,
              title: resolveDocumentTitle(params.title),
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
  },
);
