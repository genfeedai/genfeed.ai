import { BotAccountLinksService } from '@api/services/bot-account-links/bot-account-links.service';
import type {
  BotChatIdentity,
  LinkedAccountBrand,
  ResolvedBotAccountLink,
} from '@api/services/bot-account-links/interfaces/bot-account-link.interface';
import { buildBotConnectResponse } from '@api/services/bot-gateway/bot-connect-response.util';
import { BotGenerationService } from '@api/services/bot-gateway/services/bot-generation.service';
import { BotPlatformAdapterRegistryService } from '@api/services/bot-gateway/services/bot-platform-adapter-registry.service';
import {
  BotCommandType,
  BotResponseType,
  CredentialPlatform,
} from '@genfeedai/contracts';
import type {
  IBotCallbackContext,
  IBotMessage,
  IBotPlatformAdapter,
  IBotResponse,
} from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { HttpException, HttpStatus, Injectable } from '@nestjs/common';

@Traced()
@Injectable()
export class BotGatewayService {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly loggerService: LoggerService,
    private readonly adapterRegistry: BotPlatformAdapterRegistryService,
    private readonly accountLinks: BotAccountLinksService,
    private readonly generationService: BotGenerationService,
  ) {}

  /**
   * Get adapter for a platform
   */
  getAdapter(platform: CredentialPlatform): IBotPlatformAdapter | undefined {
    return this.adapterRegistry.getAdapter(platform);
  }

  /**
   * Handle Discord ping interaction (required for Discord bot verification)
   */
  handlePing(platform: CredentialPlatform): { type: number } {
    const adapter = this.getAdapter(platform);
    if (!adapter) {
      throw new HttpException(
        { detail: 'Unsupported platform', title: 'Bad Request' },
        HttpStatus.BAD_REQUEST,
      );
    }

    return adapter.buildImmediateResponse(BotResponseType.PONG) as {
      type: number;
    };
  }

  /**
   * Handle incoming bot interaction
   */
  async handleInteraction(
    platform: CredentialPlatform,
    body: unknown,
  ): Promise<IBotResponse> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    const adapter = this.getAdapter(platform);
    if (!adapter) {
      throw new HttpException(
        { detail: 'Unsupported platform', title: 'Bad Request' },
        HttpStatus.BAD_REQUEST,
      );
    }

    const message = await adapter.parseMessage(body);
    if (!message) {
      this.loggerService.warn(`${url} could not parse message`);
      return {
        message: 'Could not understand the command',
        type: 'error',
      };
    }

    this.loggerService.log(`${url} processing command`, {
      command: message.command,
      platform,
      platformUserId: message.platformUserId,
    });

    switch (message.command) {
      case BotCommandType.PROMPT_IMAGE:
      case BotCommandType.PROMPT_VIDEO:
        return this.handleGenerationCommand(message);

      case BotCommandType.SET_BRAND:
        return this.handleSetBrandCommand(message);

      case BotCommandType.STATUS:
        return this.handleStatusCommand(message);

      case BotCommandType.LINK:
        return this.handleLinkCommand(message);

      case BotCommandType.NEW_CONVERSATION:
        return this.handleNewConversationCommand(message);

      case BotCommandType.UNLINK:
        return this.handleUnlinkCommand(message);

      default:
        return {
          message: 'Unknown command',
          type: 'error',
        };
    }
  }

  /**
   * Connect the sender's chat account. With a code the chat answers a link
   * made in Genfeed; without one it offers a link to open in Genfeed. Either
   * way nothing is connected until the person confirms it signed in.
   */
  private async handleLinkCommand(message: IBotMessage): Promise<IBotResponse> {
    if (message.isSharedChat) {
      return this.privateChatResponse();
    }

    if (message.linkCode) {
      const claim = await this.accountLinks.claimFromChat(
        message.linkCode,
        this.identityOf(message),
      );
      switch (claim.status) {
        case 'claimed':
          return this.privateText(
            `Almost done. Go back to Genfeed and confirm this chat account for ${claim.organizationLabel}. Only confirm if you opened the link from your own Genfeed account.`,
          );
        case 'connected-elsewhere':
          return this.privateText(
            'This chat account is already connected to another Genfeed account or workspace. Send /unlink first, then open the link again.',
          );
        case 'expired':
          return this.privateText(
            'This link has expired or was already used. Make a new one in your Genfeed settings, or send /link.',
          );
      }
    }

    if (await this.resolveSender(message)) {
      return this.privateText(
        'This chat account is already connected to Genfeed. Send /unlink to disconnect it.',
      );
    }
    return this.connectResponse(message);
  }

  /** The next message opens a new thread; the earlier one stays in Genfeed. */
  private async handleNewConversationCommand(
    message: IBotMessage,
  ): Promise<IBotResponse> {
    const account = await this.resolveSender(message);
    if (!account) {
      return this.connectResponse(message);
    }
    await this.accountLinks.setConversation(account, { threadId: null });
    return this.privateText('New conversation started. What should we make?');
  }

  private async handleUnlinkCommand(
    message: IBotMessage,
  ): Promise<IBotResponse> {
    const isUnlinked = await this.accountLinks.unlinkFromChat({
      platform: message.platform,
      remoteUserId: message.platformUserId,
    });
    return this.privateText(
      isUnlinked
        ? 'Disconnected. This chat account can no longer act for your Genfeed account.'
        : 'This chat account is not connected to Genfeed.',
    );
  }

  /**
   * Handle image/video generation commands
   */
  private async handleGenerationCommand(
    message: IBotMessage,
  ): Promise<IBotResponse> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    if (!message.prompt || message.prompt.trim().length === 0) {
      return {
        message:
          'Please provide a prompt. Usage: /prompt-image your description here',
        type: 'text',
      };
    }

    const account = await this.resolveSender(message);
    if (!account) {
      return this.connectResponse(message);
    }

    let { brandId } = account;
    if (message.brandName) {
      const brands = await this.accountLinks.listBrands(account);
      const brand = this.findBrand(brands, message.brandName);
      if (!brand) {
        return this.brandNotFoundResponse(message.brandName, brands);
      }
      brandId = brand.id;
    }

    const callbackContext: IBotCallbackContext = {
      applicationId: message.applicationId || '',
      chatId: message.chatId,
      interactionToken: message.interactionToken || '',
      platform: message.platform,
    };

    // Trigger generation
    try {
      const result = await this.generationService.triggerGeneration(
        {
          brandId,
          organizationId: account.organizationId,
          userId: account.userId,
        },
        message.command,
        message.prompt,
        callbackContext,
      );

      this.loggerService.log(`${url} generation triggered`, {
        ingredientId: result.ingredientId,
      });

      return {
        message: result.message,
        type: 'deferred',
      };
    } catch (error: unknown) {
      this.loggerService.error(`${url} generation failed`, error);
      const creditMessage = this.insufficientCreditsMessage(error);
      if (creditMessage) {
        return { message: creditMessage, type: 'text' };
      }
      return {
        message: 'Failed to start generation. Please try again later.',
        type: 'error',
      };
    }
  }

  /**
   * Handle set-brand command
   */
  private async handleSetBrandCommand(
    message: IBotMessage,
  ): Promise<IBotResponse> {
    if (!message.brandName) {
      return {
        message:
          'Please specify a brand name. Usage: /set-brand your-brand-name',
        type: 'text',
      };
    }

    const account = await this.resolveSender(message);
    if (!account) {
      return this.connectResponse(message);
    }

    const brands = await this.accountLinks.listBrands(account);
    const brand = this.findBrand(brands, message.brandName);
    if (!brand) {
      return this.brandNotFoundResponse(message.brandName, brands);
    }

    // A thread keeps the brand it started with, so a new brand needs a new one.
    await this.accountLinks.setConversation(account, {
      brandId: brand.id,
      threadId: null,
    });
    return {
      message: `Active brand set to: ${brand.label}\nYour next message starts a new conversation for this brand.`,
      type: 'text',
    };
  }

  /**
   * Handle status command
   */
  private async handleStatusCommand(
    message: IBotMessage,
  ): Promise<IBotResponse> {
    const account = await this.resolveSender(message);
    if (!account) {
      return this.connectResponse(message);
    }

    // Get user's brands and credits
    const [brands, { balance }] = await Promise.all([
      this.accountLinks.listBrands(account),
      this.generationService.checkCredits(account.organizationId, 0),
    ]);

    const currentBrand = brands.find((brand) => brand.id === account.brandId);
    const brandList = brands
      .map(
        (brand) =>
          `• ${brand.label}${brand.id === account.brandId ? ' (active)' : ''}`,
      )
      .join('\n');

    return {
      message: `Account status\n\nCredits: ${balance}\nActive brand: ${currentBrand?.label || 'Unknown'}\n\nAvailable brands:\n${brandList}`,
      type: 'text',
    };
  }

  private resolveSender(
    message: IBotMessage,
  ): Promise<ResolvedBotAccountLink | null> {
    return this.accountLinks.resolve(message.platform, message.platformUserId);
  }

  private identityOf(message: IBotMessage): BotChatIdentity {
    return {
      platform: message.platform,
      remoteLabel: message.platformUserLabel,
      remoteUserId: message.platformUserId,
    };
  }

  private async connectResponse(message: IBotMessage): Promise<IBotResponse> {
    if (message.isSharedChat) {
      return this.privateChatResponse();
    }
    const { url } = await this.accountLinks.startFromChat(
      this.identityOf(message),
    );
    return buildBotConnectResponse(message.platform, url);
  }

  private privateChatResponse(): IBotResponse {
    return this.privateText(
      'Open a private chat with me and send /link to connect your Genfeed account.',
    );
  }

  private privateText(message: string): IBotResponse {
    return { isPrivate: true, message, type: 'text' };
  }

  private findBrand(
    brands: LinkedAccountBrand[],
    name: string,
  ): LinkedAccountBrand | undefined {
    const wanted = name.trim().toLowerCase();
    return brands.find((brand) => brand.label.toLowerCase() === wanted);
  }

  private brandNotFoundResponse(
    name: string,
    brands: LinkedAccountBrand[],
  ): IBotResponse {
    const brandList = brands.map((brand) => `• ${brand.label}`).join('\n');
    return {
      message: `Brand "${name}" not found. Available brands:\n${brandList}`,
      type: 'text',
    };
  }

  private insufficientCreditsMessage(error: unknown): string | undefined {
    if (!(error instanceof HttpException)) {
      return undefined;
    }

    const response = error.getResponse();
    if (!response || typeof response !== 'object') {
      return undefined;
    }

    const { detail, title } = response as {
      detail?: unknown;
      title?: unknown;
    };
    return title === 'Insufficient credits' && typeof detail === 'string'
      ? detail
      : undefined;
  }
}
