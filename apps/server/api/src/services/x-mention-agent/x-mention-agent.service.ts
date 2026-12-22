import { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
import {
  AgentTurnAcceptanceService,
  buildAgentTurnIdempotencyKey,
} from '@api/services/agent-orchestrator/agent-turn-acceptance.service';
import type { AgentSourcePost } from '@api/services/agent-orchestrator/interfaces/agent-chat.interface';
import { BotAccountLinksService } from '@api/services/bot-account-links/bot-account-links.service';
import { TwitterService } from '@api/services/integrations/twitter/services/twitter.service';
import { XActivityWebhookService } from '@api/services/reply-bot/x-activity-webhook.service';
import {
  X_MENTION_DAILY_ACCOUNT_LIMIT,
  X_MENTION_POST_READ_TIMEOUT_MS,
} from '@api/services/reply-bot/x-mention.constants';
import {
  decodeXPostText,
  mentionsXUsername,
  readXMention,
  type XMention,
} from '@api/services/reply-bot/x-mention-event.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { CredentialPlatform } from '@genfeedai/contracts';
import { X_MENTIONS_FEATURE_FLAG } from '@genfeedai/contracts/constants';
import { LoggerService } from '@libs/logger/logger.service';
import { runAcrossBrands } from '@libs/prisma/brand-limit.context';
import { Traced } from '@libs/tracing/traced';
import { HttpException, Injectable, OnModuleInit } from '@nestjs/common';

const DAY_MS = 24 * 60 * 60 * 1000;
const CLIENT_REQUEST_PREFIX = 'x-mention:';

type XPost = Awaited<ReturnType<TwitterService['getTweetById']>>;
type MentionOwner = { organizationId: string; userId: string };

/**
 * Starts an agent thread in a person's own Genfeed account when they mention
 * Genfeed on X (#13965). The result stays in that account: nothing is posted
 * or answered on X. Mentions from people who linked no account are dropped
 * without a trace. The post the mention is about only ever reaches the agent
 * as a quoted source post, never as part of the instruction.
 */
@Traced()
@Injectable()
export class XMentionAgentService implements OnModuleInit {
  private readonly context = XMentionAgentService.name;

  constructor(
    private readonly webhook: XActivityWebhookService,
    private readonly platformSettings: PlatformSettingsService,
    private readonly accountLinks: BotAccountLinksService,
    private readonly agentTurns: AgentTurnAcceptanceService,
    private readonly twitter: TwitterService,
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {}

  onModuleInit(): void {
    this.webhook.bindMentionHandler((payload) => this.start(payload));
  }

  /**
   * Resolves to whether the mention started a thread. Throws when a retry can
   * help: X then delivers it again, and the post id keeps it to one thread.
   */
  async start(payload: unknown, now = new Date()): Promise<boolean> {
    const settings = await this.platformSettings.getFeatureSettingsState();
    if (
      !settings.isResolved ||
      !settings.settings.flags[X_MENTIONS_FEATURE_FLAG]
    ) {
      return false;
    }

    const mention = readXMention(payload);
    if (!mention) return false;
    const account = await this.accountLinks.resolve(
      CredentialPlatform.TWITTER,
      mention.authorId,
    );
    if (!account) return false;

    const clientRequestId = `${CLIENT_REQUEST_PREFIX}${mention.postId}`;
    if (!(await this.canStart(account, clientRequestId, now))) return false;

    const source = await this.readSource(mention);
    if (!source.isDeliberate) return false;

    try {
      const turn = await this.agentTurns.accept(
        {
          brandId: account.brandId,
          clientRequestId,
          content: mention.instruction,
          hostSupportsApproval: true,
          ...(source.post ? { pageContext: { sourcePost: source.post } } : {}),
        },
        { organizationId: account.organizationId, userId: account.userId },
      );
      this.logger.log('X mention started an agent thread', {
        context: this.context,
        organizationId: account.organizationId,
        threadId: turn.threadId,
      });
      return true;
    } catch (error: unknown) {
      // A refusal stays a refusal, and X bills every new delivery.
      if (!(error instanceof HttpException) || error.getStatus() >= 500) {
        throw error;
      }
      this.logger.warn('X mention was refused', {
        context: this.context,
        organizationId: account.organizationId,
        reason: error.message,
      });
      return false;
    }
  }

  /** Not started before, and the account is below its daily limit. */
  private async canStart(
    owner: MentionOwner,
    clientRequestId: string,
    now: Date,
  ): Promise<boolean> {
    const started = await this.prisma.workflowExecution.findFirst({
      select: { id: true },
      where: scopedWhere(owner.organizationId, {
        idempotencyKey: this.idempotencyKey(owner, clientRequestId),
      }),
    });
    if (started) return false;

    // A per-account daily cap, whichever brand each run was for.
    const startedToday = await runAcrossBrands(() =>
      this.prisma.workflowExecution.count({
        where: scopedWhere(owner.organizationId, {
          createdAt: { gte: new Date(now.getTime() - DAY_MS) },
          idempotencyKey: {
            startsWith: this.idempotencyKey(owner, CLIENT_REQUEST_PREFIX),
          },
          userId: owner.userId,
        }),
      }),
    );
    if (startedToday < X_MENTION_DAILY_ACCOUNT_LIMIT) return true;
    this.logger.warn('X mention is over the daily limit of its account', {
      context: this.context,
      organizationId: owner.organizationId,
    });
    return false;
  }

  private idempotencyKey(owner: MentionOwner, clientRequestId: string): string {
    return buildAgentTurnIdempotencyKey(
      owner.organizationId,
      owner.userId,
      clientRequestId,
    );
  }

  /**
   * The post the mention is about, and whether its author meant to ask
   * Genfeed. A reply under a post by or about Genfeed carries the handle
   * without its author typing it, so when the handle proves nothing and the
   * post replied to cannot be read, nothing starts.
   */
  private async readSource(
    mention: XMention,
  ): Promise<{ isDeliberate: boolean; post?: AgentSourcePost }> {
    if (!mention.isReply) {
      return mention.linkedPostId
        ? {
            isDeliberate: true,
            post: toSourcePost(
              mention.linkedPostId,
              await this.readPost(mention.linkedPostId),
            ),
          }
        : { isDeliberate: true };
    }

    const parentId =
      mention.repliedToId ?? (await this.readPost(mention.postId))?.repliedToId;
    const parent = parentId ? await this.readPost(parentId) : null;
    if (mention.isPossiblyAutomatic) {
      if (!parent) {
        this.logger.warn('X mention skipped: its parent post is unreadable', {
          context: this.context,
        });
        return { isDeliberate: false };
      }
      if (
        parent.authorId === mention.ownUserId ||
        mentionsXUsername(parent.text, mention.ownUsername)
      ) {
        return { isDeliberate: false };
      }
    }
    return {
      isDeliberate: true,
      post: toSourcePost(parentId ?? mention.postId, parent),
    };
  }

  private async readPost(postId: string): Promise<XPost | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        this.twitter.getTweetById(postId),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new Error('Reading the X post timed out')),
            X_MENTION_POST_READ_TIMEOUT_MS,
          );
        }),
      ]);
    } catch (error: unknown) {
      this.logger.warn('X post for a mention could not be read', {
        context: this.context,
        reason: error instanceof Error ? error.message : String(error),
      });
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Only the link when the post could not be read. */
function toSourcePost(postId: string, post: XPost | null): AgentSourcePost {
  return post
    ? {
        author: post.authorUsername,
        platform: 'x',
        text: decodeXPostText(post.text),
        url: post.url,
      }
    : { platform: 'x', url: `https://x.com/i/status/${postId}` };
}
