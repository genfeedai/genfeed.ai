import {
  SERVER_TOKENS,
  type ServerCredentialStore,
} from '@api/server.dependencies';
import { isThreadsPermissionError } from '@api/services/integrations/threads/utils/threads-permission-error.util';
import type {
  CollectedSourcePost,
  SourceCollectContext,
  SourceCollectResult,
} from '@api/services/source-collector/source-collector.types';
import { CredentialPlatform, SocialSourcePlatform } from '@genfeedai/contracts';
import { THREADS_KEYWORD_SEARCH_SCOPE } from '@genfeedai/contracts/constants';
import {
  THREADS_API_VERSION,
  THREADS_GRAPH_URL,
} from '@genfeedai/integrations';
import {
  isRecord,
  readNonEmptyString,
} from '@genfeedai/utils/data/extract.util';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { HttpService } from '@nestjs/axios';
import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';

const DEFAULT_LIMIT = 25;
/** Meta's cap on posts per `keyword_search` call. */
const MAX_LIMIT = 100;
const REQUEST_TIMEOUT_MS = 15_000;

const POST_FIELDS = [
  'id',
  'text',
  'media_type',
  'media_url',
  'thumbnail_url',
  'permalink',
  'timestamp',
  'username',
  'topic_tag',
].join(',');

const CONNECT_MESSAGE = 'Connect a Threads account to follow a Threads search.';
const RECONNECT_MESSAGE =
  'Reconnect Threads and grant keyword search access to follow a Threads search.';

function readTimestamp(value: unknown): Date | undefined {
  const timestamp = readNonEmptyString(value);
  const date = timestamp ? new Date(timestamp) : undefined;
  return date && !Number.isNaN(date.getTime()) ? date : undefined;
}

function mapSearchNode(node: unknown): CollectedSourcePost | undefined {
  if (!isRecord(node)) {
    return undefined;
  }
  const id = readNonEmptyString(node.id);
  if (!id) {
    return undefined;
  }
  const username = readNonEmptyString(node.username);
  const mediaUrl = readNonEmptyString(node.media_url);
  const topicTag = readNonEmptyString(node.topic_tag);

  return {
    authorDisplayName: username,
    authorUsername: username,
    contentType: readNonEmptyString(node.media_type)?.toLowerCase(),
    contentUrl: readNonEmptyString(node.permalink),
    createdAt: readTimestamp(node.timestamp),
    hashtags: topicTag ? [topicTag] : [],
    id,
    mediaUrls: mediaUrl ? [mediaUrl] : [],
    platform: SocialSourcePlatform.THREADS,
    text: typeof node.text === 'string' ? node.text : '',
    thumbnailUrl: readNonEmptyString(node.thumbnail_url),
  };
}

/**
 * Newest public Threads posts that contain a phrase, read through Meta's
 * official keyword search with the brand's own Threads account. There is no
 * app-level token and no scraper fallback, so a brand without a Threads
 * account, or whose grant lacks `threads_keyword_search`, is told to connect.
 *
 * Until Meta approves the app for that permission, the search only covers the
 * connected account's own posts. Meta returns no view or like counts here.
 */
@Traced()
@Injectable()
export class ThreadsKeywordSearchProvider {
  readonly name = 'brand-oauth' as const;

  private readonly apiBase: string;

  constructor(
    configService: ConfigService,
    @Inject(SERVER_TOKENS.credentials)
    private readonly credentialsService: ServerCredentialStore,
    private readonly httpService: HttpService,
  ) {
    this.apiBase = `${
      configService.get('THREADS_GRAPH_URL') || THREADS_GRAPH_URL
    }/${configService.get('THREADS_API_VERSION') || THREADS_API_VERSION}`;
  }

  async search(
    phrase: string,
    context: SourceCollectContext,
  ): Promise<SourceCollectResult> {
    const accessToken = await this.resolveAccessToken(context);
    const limit = Math.min(
      MAX_LIMIT,
      Math.max(1, Math.trunc(context.limit ?? DEFAULT_LIMIT)),
    );
    const nodes = await this.readNodes(phrase, accessToken, limit, context);

    const posts: CollectedSourcePost[] = [];
    for (const node of nodes) {
      const post = mapSearchNode(node);
      if (!post) {
        continue;
      }
      if (context.sinceId && post.id === context.sinceId) {
        break;
      }
      posts.push(post);
    }

    return {
      handle: phrase,
      platform: SocialSourcePlatform.THREADS,
      posts,
      provider: this.name,
    };
  }

  private async readNodes(
    phrase: string,
    accessToken: string,
    limit: number,
    context: SourceCollectContext,
  ): Promise<unknown[]> {
    try {
      const response = await firstValueFrom(
        this.httpService.get<{ data?: unknown }>(
          `${this.apiBase}/keyword_search`,
          {
            params: {
              access_token: accessToken,
              fields: POST_FIELDS,
              limit,
              q: phrase,
              search_type: 'RECENT',
              ...(context.since
                ? { since: Math.floor(context.since.getTime() / 1000) }
                : {}),
            },
            timeout: REQUEST_TIMEOUT_MS,
          },
        ),
      );
      return Array.isArray(response.data?.data) ? response.data.data : [];
    } catch (error: unknown) {
      throw isThreadsPermissionError(error)
        ? new BadRequestException(RECONNECT_MESSAGE)
        : error;
    }
  }

  private async resolveAccessToken(
    context: SourceCollectContext,
  ): Promise<string> {
    const { brandId, credentialId, organizationId } = context;
    const credential =
      brandId && organizationId
        ? await this.credentialsService.resolveBrandAccount({
            brandId,
            credentialId,
            organizationId,
            platform: CredentialPlatform.THREADS,
          })
        : null;
    if (!credential?.accessToken) {
      throw new BadRequestException(CONNECT_MESSAGE);
    }
    // An account connected before grants were recorded is checked by Meta.
    if (
      credential.grantedScopes &&
      !credential.grantedScopes.includes(THREADS_KEYWORD_SEARCH_SCOPE)
    ) {
      throw new BadRequestException(RECONNECT_MESSAGE);
    }
    return EncryptionUtil.decrypt(credential.accessToken);
  }
}
