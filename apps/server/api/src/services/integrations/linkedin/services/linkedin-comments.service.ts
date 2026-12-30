import { readNonNegativeInteger } from '@api/services/integrations/linkedin/services/linkedin-authorized-signals-evidence.mapper';
import type {
  LinkedInCommentsResponse,
  LinkedInInboxComment,
  LinkedInInboxCommentPage,
} from '@api/services/integrations/linkedin/services/linkedin-inbox.types';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';

/** `urn:li:comment:(<post urn>,<comment id>)`; the group is the post URN. */
const LINKEDIN_COMMENT_URN_PATTERN =
  /^urn:li:comment:\((urn:li:[^,]+),[^)]+\)$/;

/**
 * Resolvers stay local function types, as in `LinkedInAnalyticsService`: the
 * class is `@Traced` and built by hand, and an imported type in its
 * constructor would be erased from decorator metadata.
 */
type ResolveLinkedInAccessToken = (
  organizationId: string,
  brandId: string,
  credentialId?: string,
) => Promise<string>;

type ResolveLinkedInMemberAuth = (
  organizationId: string,
  brandId: string,
  credentialId?: string,
) => Promise<{ accessToken: string; authorUrn: string }>;

/**
 * Reads and answers comments on a member's LinkedIn posts, as the connected
 * member. `LinkedInService` owns the credential and hands in its resolvers.
 */
@Traced()
export class LinkedInCommentsService {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly httpService: HttpService,
    private readonly loggerService: LoggerService,
    private readonly resolveAccessToken: ResolveLinkedInAccessToken,
    private readonly resolveMemberAuth: ResolveLinkedInMemberAuth,
  ) {}

  /**
   * List one page of comments on a published LinkedIn share/UGC post.
   * Replies keep the top-level comment id as their thread id.
   * @param credentialId - which connected LinkedIn account this runs as. A brand
   *   may hold several; without an id this falls back to its oldest one.
   */
  async listPostComments(
    organizationId: string,
    brandId: string,
    postUrn: string,
    options: { limit?: number; start?: number } = {},
    credentialId?: string,
  ): Promise<LinkedInInboxCommentPage> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const decryptedAccessToken = await this.resolveAccessToken(
        organizationId,
        brandId,
        credentialId,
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

      const elements = response.data.elements ?? [];
      const comments = elements.flatMap((element) => {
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

      // Comments without text are dropped above but still take up a position. A
      // page with fewer elements than requested is the last one, unless
      // LinkedIn counts more comments than it reaches.
      const total = readNonNegativeInteger(response.data.paging?.total);
      const end = start + count;
      return {
        comments,
        ...(elements.length === count || end < (total ?? 0)
          ? { nextStart: end }
          : {}),
        ...(total === undefined ? {} : { total }),
      };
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
  async replyToComment(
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
}
