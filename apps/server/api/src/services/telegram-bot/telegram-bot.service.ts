/**
 * Telegram Bot Service
 *
 * Workflow execution bot using grammy. Allows users to browse and execute
 * Genfeed workflows via Telegram with conversational input collection.
 * Uses the shared immutable workflow engine and Genfeed action executors.
 *
 * Separate from the existing TelegramService (social auth integration).
 *
 * This service owns the bot lifecycle and transport (polling/webhook) and wires
 * handlers to its collaborators:
 *  - {@link TelegramAuthContextService} — per-chat authentication context
 *  - {@link TelegramConversationService} — conversational workflow runner
 *  - {@link TelegramWorkflowRunnerService} — workflow execution + results
 */

import { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { TelegramGroupLinkService } from '@api/services/integrations/telegram/services/telegram-group-link.service';
import { TelegramAuthContextService } from '@api/services/telegram-bot/telegram-auth-context.service';
import {
  TELEGRAM_BOT_CONSTANTS,
  TELEGRAM_BOT_ENV,
} from '@api/services/telegram-bot/telegram-bot.constants';
import type { WorkflowJson } from '@api/services/telegram-bot/telegram-bot.types';
import { TelegramConversationService } from '@api/services/telegram-bot/telegram-conversation.service';
import { TelegramMessageHandlerService } from '@api/services/telegram-bot/telegram-message-handler.service';
import {
  loadTelegramWorkflows,
  toTelegramSystemWorkflowDefinition,
} from '@api/services/telegram-bot/telegram-workflow-loader';
import { TelegramWorkflowRunnerService } from '@api/services/telegram-bot/telegram-workflow-runner.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  Injectable,
  type OnModuleDestroy,
  type OnModuleInit,
  Optional,
} from '@nestjs/common';
import type { Bot, Context } from 'grammy';

@Traced()
@Injectable()
export class TelegramBotService implements OnModuleInit, OnModuleDestroy {
  private bot: Bot | null = null;
  private allowedUserIds: Set<number> = new Set();
  private isRunning = false;

  private readonly authContexts: TelegramAuthContextService;
  private readonly runner: TelegramWorkflowRunnerService;
  private readonly conversation: TelegramConversationService;
  private readonly messageHandler: TelegramMessageHandlerService;

  constructor(
    private readonly configService: ConfigService,
    private readonly loggerService: LoggerService,
    private readonly systemWorkflowRunner: SystemWorkflowRunnerService,
    private readonly prisma: PrismaService,
    @Optional() private readonly apiKeysService?: ApiKeysService,
    @Optional() private readonly filesClientService?: FilesClientService,
    @Optional() private readonly groupLinkService?: TelegramGroupLinkService,
  ) {
    this.authContexts = new TelegramAuthContextService(this.apiKeysService);
    this.runner = new TelegramWorkflowRunnerService(
      this.loggerService,
      this.systemWorkflowRunner,
      this.prisma,
      (chatId) => this.authContexts.resolveLiveAuthContext(chatId),
    );
    this.conversation = new TelegramConversationService(this.runner);
    this.messageHandler = new TelegramMessageHandlerService(
      this.loggerService,
      this.conversation,
      this.filesClientService,
    );
  }

  async onModuleInit() {
    const token = this.configService.get(TELEGRAM_BOT_ENV.TOKEN);
    if (!token) {
      this.loggerService.warn(
        'TelegramBotService: TELEGRAM_BOT_TOKEN not set, bot disabled',
      );
      return;
    }

    const mode = String(
      this.configService.get(TELEGRAM_BOT_ENV.MODE) || 'polling',
    );
    if (mode === 'polling' && !this.configService.isDevTelegramPollingEnabled) {
      this.loggerService.log(
        'TelegramBotService: polling disabled for local development',
      );
      return;
    }

    const allowedIds = this.configService.get(
      TELEGRAM_BOT_ENV.ALLOWED_USER_IDS,
    );
    if (allowedIds) {
      for (const id of String(allowedIds).split(',')) {
        const parsed = parseInt(id.trim(), 10);
        if (!Number.isNaN(parsed)) {
          this.allowedUserIds.add(parsed);
        }
      }
    }

    if (this.allowedUserIds.size === 0) {
      this.loggerService.warn(
        `TelegramBotService: a bot token is configured but ${TELEGRAM_BOT_ENV.ALLOWED_USER_IDS} names no user, so every command will be refused. Set it to the comma-separated Telegram user ids allowed to drive this bot.`,
      );
    }

    const defaultOrganizationId = this.configService.get(
      TELEGRAM_BOT_ENV.DEFAULT_ORGANIZATION_ID,
    );
    const defaultUserId = this.configService.get(
      TELEGRAM_BOT_ENV.DEFAULT_USER_ID,
    );
    if (defaultOrganizationId && defaultUserId) {
      this.authContexts.setDefaultAuthContext({
        authType: 'better_auth',
        organizationId: String(defaultOrganizationId),
        userId: String(defaultUserId),
      });
      this.loggerService.log(
        'TelegramBotService: default org/user context enabled for workflows',
      );
    }

    await this.loadWorkflows();

    // grammy is loaded only when a bot token is configured (boot heap budget).
    const { Bot: GrammyBot } = await import('grammy');
    this.bot = new GrammyBot(String(token));
    this.messageHandler.setBotToken(String(token));
    this.setupHandlers();

    // Start based on mode
    if (mode === 'polling') {
      this.startPolling();
    }
    // Webhook mode is handled by the controller
  }

  async onModuleDestroy() {
    await this.stopBot();
  }

  /** Load action-backed recipes and register hidden system workflows. */
  private async loadWorkflows() {
    const workflows = await loadTelegramWorkflows(this.loggerService);
    for (const [workflowId, workflow] of workflows) {
      this.systemWorkflowRunner.registerWorkflow(
        toTelegramSystemWorkflowDefinition(workflowId, workflow),
      );
    }
    this.conversation.setWorkflows(workflows);
  }

  /**
   * Check if a user is authorized to use the bot.
   *
   * An unconfigured allowlist denies everyone. The bot spends the deployment's
   * credits and can reach its workflow runners, so an operator who provisions a
   * token without naming the users is treated as having named nobody.
   */
  private isAuthorized(userId: number): boolean {
    return this.allowedUserIds.has(userId);
  }

  /** Wire bot command, callback, and message handlers to the collaborators. */
  private setupHandlers() {
    if (!this.bot) {
      return;
    }

    const { COMMANDS } = TELEGRAM_BOT_CONSTANTS;

    // A customer adds the bot to their group from the connect screen, which
    // makes Telegram send `/start <code>` there. Anyone who can add a bot may
    // do it, so it runs before the operator allowlist.
    this.bot.command(COMMANDS.START, async (ctx, next) => {
      const isGroup =
        ctx.chat?.type === 'group' || ctx.chat?.type === 'supergroup';
      const code = String(ctx.match ?? '').trim();
      // Anything that is not one of our codes is someone else's `/start` in a
      // group the bot sits in: stay silent rather than answer it.
      if (!isGroup || !this.groupLinkService?.isLinkCode(code)) {
        await next();
        return;
      }
      await this.handleGroupLink(ctx, code);
    });

    // Authorization middleware
    this.bot.use(async (ctx, next) => {
      const userId = ctx.from?.id;
      if (!userId || !this.isAuthorized(userId)) {
        // The bot sits in customers' groups too; only a private chat gets the refusal.
        if (ctx.chat?.type === 'private') {
          await ctx.reply('⛔ You are not authorized to use this bot.');
        }
        return;
      }
      await next();
    });

    this.bot.command(COMMANDS.CONNECT, (ctx) =>
      this.authContexts.handleConnect(ctx),
    );

    // /start and /workflows - list available workflows
    this.bot.command([COMMANDS.START, COMMANDS.WORKFLOWS], async (ctx) => {
      const chatId = ctx.chat?.id;
      if (chatId && this.conversation.isExecuting(chatId)) {
        await ctx.reply(
          '⏳ A workflow is currently running. Please wait for it to finish or use /cancel.',
        );
        return;
      }
      await this.conversation.handleWorkflowList(ctx);
    });

    // /cancel - cancel current conversation
    this.bot.command(COMMANDS.CANCEL, (ctx) =>
      this.conversation.handleCancelCommand(ctx),
    );

    // /status - workflow bot status for this chat
    this.bot.command(COMMANDS.STATUS, (ctx) => this.handleStatusCommand(ctx));

    // Callback queries (inline keyboard buttons)
    this.bot.on('callback_query:data', (ctx) =>
      this.conversation.handleCallbackQuery(ctx),
    );

    // Photo messages (for image inputs)
    this.bot.on('message:photo', (ctx) => this.messageHandler.handlePhoto(ctx));

    // Audio/video messages (for workflow media inputs)
    this.bot.on('message:audio', (ctx) => this.messageHandler.handleAudio(ctx));
    this.bot.on('message:voice', (ctx) => this.messageHandler.handleAudio(ctx));
    this.bot.on('message:video', (ctx) => this.messageHandler.handleVideo(ctx));
    this.bot.on('message:document', (ctx) =>
      this.messageHandler.handleDocument(ctx),
    );

    // Text messages (for prompt/text inputs)
    this.bot.on('message:text', (ctx) => this.messageHandler.handleText(ctx));
  }

  /** Connect the group that sent a one-time add-bot code to its brand. */
  private async handleGroupLink(ctx: Context, code: string): Promise<void> {
    const chat = ctx.chat;
    const senderId = ctx.from?.id;
    if (!chat || !senderId || !this.groupLinkService) {
      return;
    }

    // The bot may already sit in groups that belong to others, so only someone
    // who runs this group can attach it to a brand. Checked before the code is
    // spent, so a member's attempt leaves the link usable.
    let senderStatus: string;
    try {
      senderStatus = (await ctx.api.getChatMember(chat.id, senderId)).status;
    } catch {
      // Telegram only answers this for other users when the bot is an admin.
      await ctx.reply(
        'Genfeed cannot check who you are in this group. Make Genfeed an admin of the group, then connect it again from Genfeed.',
      );
      return;
    }
    if (senderStatus !== 'creator' && senderStatus !== 'administrator') {
      await ctx.reply('Only a group admin can connect this group to Genfeed.');
      return;
    }

    const linked = await this.groupLinkService.linkChat(code, {
      id: chat.id,
      title: 'title' in chat ? chat.title : undefined,
      username: 'username' in chat ? chat.username : undefined,
    });

    await ctx.reply(
      linked
        ? `Connected. Posts for ${linked.brandLabel || 'your brand'} can now go to this group.`
        : 'This link has expired or was already used. Start again from Genfeed to connect this group.',
    );
  }

  /** /status - report workflow-bot status for this chat. */
  private async handleStatusCommand(ctx: Context): Promise<void> {
    const chatId = ctx.chat?.id;
    const { statusLine } = this.conversation.describeStatus(chatId);
    const connectedContext = chatId
      ? await this.authContexts.resolveLiveAuthContext(chatId)
      : null;

    await ctx.reply(
      `🤖 Genfeed Bot\n` +
        `📦 Workflows loaded: ${this.conversation.workflowsLoaded()}\n` +
        `💬 Active conversations: ${this.conversation.getActiveCount()}\n` +
        `🔐 Chat context: ${
          connectedContext
            ? `${connectedContext.authType} (${connectedContext.organizationId})`
            : 'not connected'
        }\n` +
        `🔧 Workflow engine: Shared\n` +
        `📍 Your status: ${statusLine}\n` +
        `✅ Status: Running`,
    );
  }

  /** Start bot in polling mode (for development). */
  private startPolling() {
    if (!this.bot || this.isRunning) {
      return;
    }

    try {
      this.isRunning = true;
      // `bot.start` resolves when polling stops, so a polling failure
      // arrives as a rejection that the surrounding try/catch cannot see.
      this.bot
        .start({
          onStart: () => {
            this.loggerService.log(
              'TelegramBotService: Bot started (polling mode)',
            );
          },
        })
        .catch((error: unknown) => {
          this.isRunning = false;
          this.loggerService.error('TelegramBotService: Polling stopped', {
            error,
          });
        });
    } catch (error) {
      this.isRunning = false;
      this.loggerService.error('TelegramBotService: Failed to start polling', {
        error,
      });
    }
  }

  /** Stop the bot. */
  async stopBot() {
    if (this.bot && this.isRunning) {
      await this.bot.stop();
      this.isRunning = false;
      this.loggerService.log('TelegramBotService: Bot stopped');
    }
  }

  /** Handle incoming webhook update (for production). */
  async handleWebhookUpdate(update: unknown) {
    if (!this.bot) {
      throw new Error('Bot not initialized');
    }
    await this.bot.handleUpdate(update as Parameters<Bot['handleUpdate']>[0]);
  }

  /** Get bot status info. */
  getStatus() {
    return {
      activeConversations: this.conversation.getActiveCount(),
      allowedUsers: this.allowedUserIds.size,
      connectedChats: this.authContexts.getConnectedChatCount(),
      engineReady: this.conversation.workflowsLoaded() > 0,
      hasDefaultContext: this.authContexts.hasDefaultContext(),
      running: this.isRunning,
      workflowsLoaded: this.conversation.workflowsLoaded(),
    };
  }

  /** Get loaded workflows for external use. */
  getWorkflows(): Map<string, WorkflowJson> {
    return this.conversation.getWorkflows();
  }
}
