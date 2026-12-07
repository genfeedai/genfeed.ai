import { BotGenerationService } from '@api/services/bot-gateway/services/bot-generation.service';
import { BotPlatformAdapterRegistryService } from '@api/services/bot-gateway/services/bot-platform-adapter-registry.service';
import { BotUserResolverService } from '@api/services/bot-gateway/services/bot-user-resolver.service';
import {
  BotCommandType,
  BotResponseType,
  CredentialPlatform,
} from '@genfeedai/contracts';
import { getConnectorsLandingPath } from '@genfeedai/contracts/constants';
import type {
  IBotCallbackContext,
  IBotMessage,
  IBotPlatformAdapter,
  IBotResponse,
} from '@genfeedai/contracts/interfaces';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { HttpException, HttpStatus, Injectable } from '@nestjs/common';

@Traced()
@Injectable()
export class BotGatewayService {
  private readonly constructorName: string = String(this.constructor.name);

  private readonly settingsUrl: string;

  constructor(
    private readonly configService: ConfigService,
    private readonly loggerService: LoggerService,
    private readonly adapterRegistry: BotPlatformAdapterRegistryService,
    private readonly userResolverService: BotUserResolverService,
    private readonly generationService: BotGenerationService,
  ) {
    this.settingsUrl = `${this.configService.get('APP_URL')}${getConnectorsLandingPath('api-keys')}#telegram-integration`;
  }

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

      default:
        return {
          message: 'Unknown command',
          type: 'error',
        };
    }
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
          'Please provide a prompt. Usage: `/prompt-image your description here`',
        type: 'text',
      };
    }

    // Resolve user from platform credentials
    const resolvedUser = await this.userResolverService.resolveUserWithBrand(
      message.platform,
      message.platformUserId,
      message.brandName,
    );

    if (!resolvedUser) {
      return {
        message: `Your account is not connected. Please link your ${this.getPlatformLabel(
          message.platform,
        )} account at:\n${this.settingsUrl}`,
        type: 'text',
      };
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
        resolvedUser,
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
          'Please specify a brand name. Usage: `/set-brand your-brand-name`',
        type: 'text',
      };
    }

    const resolvedUser = await this.userResolverService.resolveUser(
      message.platform,
      message.platformUserId,
    );

    if (!resolvedUser) {
      return {
        message: `Your account is not connected. Please link your ${this.getPlatformLabel(
          message.platform,
        )} account at:\n${this.settingsUrl}`,
        type: 'text',
      };
    }

    // Try to find brand by name
    const userWithBrand = await this.userResolverService.resolveUserWithBrand(
      message.platform,
      message.platformUserId,
      message.brandName,
    );

    if (!userWithBrand || userWithBrand.brandId === resolvedUser.brandId) {
      // Brand not found or same as current
      const brands = await this.userResolverService.getUserBrands(
        resolvedUser.organizationId,
      );
      const brandList = brands.map((b) => `• ${b.name}`).join('\n');

      return {
        message: `Brand "${message.brandName}" not found. Available brands:\n${brandList}`,
        type: 'text',
      };
    }

    return {
      message: `Active brand set to: **${message.brandName}**\nFuture generations will use this brand's settings.`,
      type: 'text',
    };
  }

  /**
   * Handle status command
   */
  private async handleStatusCommand(
    message: IBotMessage,
  ): Promise<IBotResponse> {
    const resolvedUser = await this.userResolverService.resolveUser(
      message.platform,
      message.platformUserId,
    );

    if (!resolvedUser) {
      return {
        message: `Your account is not connected. Please link your ${this.getPlatformLabel(
          message.platform,
        )} account at:\n${this.settingsUrl}`,
        type: 'text',
      };
    }

    // Get user's brands and credits
    const [brands, { balance }] = await Promise.all([
      this.userResolverService.getUserBrands(resolvedUser.organizationId),
      this.generationService.checkCredits(resolvedUser.organizationId, 0),
    ]);

    const currentBrand = brands.find((b) => b.id === resolvedUser.brandId);
    const brandList = brands
      .map(
        (b) => `• ${b.name}${b.id === resolvedUser.brandId ? ' (active)' : ''}`,
      )
      .join('\n');

    return {
      message: `**Account Status**\n\nCredits: ${balance}\nActive Brand: ${currentBrand?.name || 'Unknown'}\n\n**Available Brands:**\n${brandList}`,
      type: 'text',
    };
  }

  private getPlatformLabel(platform: CredentialPlatform): string {
    switch (platform) {
      case CredentialPlatform.DISCORD:
        return 'Discord';
      case CredentialPlatform.SLACK:
        return 'Slack';
      case CredentialPlatform.TELEGRAM:
        return 'Telegram';
      default:
        return 'platform';
    }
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
