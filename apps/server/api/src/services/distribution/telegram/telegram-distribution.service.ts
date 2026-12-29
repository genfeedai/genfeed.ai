import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { DistributionsService } from '@api/collections/distributions/services/distributions.service';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import {
  type BrandRestrictedCaller,
  brandRestrictionWhere,
} from '@api/helpers/utils/auth/api-key-brand-restriction.util';
import {
  buildTelegramDistributionWorkflowDefinition,
  TELEGRAM_DISTRIBUTION_ACTION_IDS,
} from '@api/services/distribution/telegram/telegram-distribution-workflow-definition';
import { TelegramBotApiService } from '@api/services/integrations/telegram/services/telegram-bot-api.service';
import {
  CredentialPlatform,
  DistributionContentType,
  DistributionPlatform,
  PublishStatus,
} from '@genfeedai/contracts';
import type { TelegramDistributionWorkflowInput } from '@genfeedai/contracts/interfaces';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import {
  BadRequestException,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';

interface SendOptions extends BrandRestrictedCaller {
  organizationId: string;
  userId: string;
  contentType: DistributionContentType;
  text?: string;
  mediaUrl?: string;
  caption?: string;
  brandId?: string;
  /** Which of the brand's Telegram accounts sends this. */
  credentialId?: string;
  scheduledAt?: Date;
}

/** A bot the organization connected, and the one chat it is connected to. */
interface TelegramTarget {
  botToken: string;
  brandId?: string;
  chatId: string;
  credentialId: string;
}

interface ProcessScheduledOptions {
  distributionId: string;
  organizationId: string;
  platform: DistributionPlatform;
}

interface TelegramDeliveryContext {
  brandId?: string;
  caption?: string;
  chatId: string;
  contentType: DistributionContentType;
  credentialId?: string;
  distributionId: string;
  mediaUrl?: string;
  organizationId: string;
  skipped?: boolean;
  text?: string;
  /** Who scheduled the send. */
  userId?: string;
}

@Traced()
@Injectable()
export class TelegramDistributionService implements OnModuleInit {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly credentialsService: CredentialsService,
    private readonly distributionsService: DistributionsService,
    private readonly workflowQueue: WorkflowExecutionQueueService,
    private readonly workflowRunner: SystemWorkflowRunnerService,
    private readonly telegramBotApi: TelegramBotApiService,
    private readonly loggerService: LoggerService,
    private readonly brandAccess: BrandAccessService,
  ) {}

  onModuleInit(): void {
    this.workflowRunner.registerAction(
      TELEGRAM_DISTRIBUTION_ACTION_IDS.CLAIM,
      ({ input }) =>
        this.claimScheduled(input.request as TelegramDistributionWorkflowInput),
    );
    this.workflowRunner.registerAction(
      TELEGRAM_DISTRIBUTION_ACTION_IDS.RESOLVE_CREDENTIAL,
      ({ input }) =>
        this.resolveScheduledCredential(
          input.delivery as TelegramDeliveryContext,
        ),
    );
    this.workflowRunner.registerAction(
      TELEGRAM_DISTRIBUTION_ACTION_IDS.SEND,
      ({ input }) =>
        this.sendScheduled(
          input.delivery as TelegramDeliveryContext,
          input.credential as { ready?: boolean },
        ),
    );
    this.workflowRunner.registerAction(
      TELEGRAM_DISTRIBUTION_ACTION_IDS.FINALIZE,
      ({ input }) => this.finalizeScheduled(input),
    );
    this.workflowRunner.registerWorkflow(
      buildTelegramDistributionWorkflowDefinition(),
    );
  }

  async sendImmediate(
    options: SendOptions,
  ): Promise<{ distributionId: string; telegramMessageId?: string }> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    const target = await this.resolveRequestedTarget(options);
    const distribution = await this.createDistribution(
      options,
      target,
      PublishStatus.PUBLISHING,
    );

    try {
      const { messageId: telegramMessageId } = await this.telegramBotApi.send(
        target.botToken,
        {
          caption: options.caption,
          chatId: target.chatId,
          contentType: options.contentType,
          mediaUrl: options.mediaUrl,
          text: options.text,
        },
      );

      await this.distributionsService.markAsPublished(
        distribution.id.toString(),
        telegramMessageId,
      );

      this.loggerService.log(`${url} sent successfully`, {
        chatId: target.chatId,
        contentType: options.contentType,
        distributionId: distribution.id,
      });

      return {
        distributionId: distribution.id.toString(),
        ...(telegramMessageId === undefined ? {} : { telegramMessageId }),
      };
    } catch (error: unknown) {
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown error';

      await this.distributionsService.markAsFailed(
        distribution.id.toString(),
        errorMessage,
      );

      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  async schedule(
    options: SendOptions & { scheduledAt: Date },
  ): Promise<{ distributionId: string }> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    const target = await this.resolveRequestedTarget(options);
    const distribution = await this.createDistribution(
      options,
      target,
      PublishStatus.SCHEDULED,
      options.scheduledAt,
    );

    this.loggerService.log(`${url} scheduled distribution`, {
      distributionId: distribution.id,
      scheduledAt: options.scheduledAt,
    });

    const now = Date.now();
    const scheduledAtMs = options.scheduledAt.getTime();
    const delayMs = Math.max(0, scheduledAtMs - now);
    const distributionId = distribution.id.toString();
    const request: TelegramDistributionWorkflowInput = {
      distributionId,
      organizationId: options.organizationId,
      platform: DistributionPlatform.TELEGRAM,
    };

    const definition = buildTelegramDistributionWorkflowDefinition();
    await this.workflowQueue.queueSystemWorkflow(
      {
        actionType: definition.canonicalId,
        canonicalId: definition.canonicalId,
        inputValues: { request },
        organizationId: options.organizationId,
        source: 'telegram-schedule',
        userId: options.userId,
      },
      `telegram-distribute-${distributionId}`,
      {
        attempts: 3,
        delayMs,
        dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE,
      },
    );

    return { distributionId };
  }

  private async claimScheduled(
    options: ProcessScheduledOptions,
  ): Promise<TelegramDeliveryContext> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    const { distributionId, organizationId, platform } = options;

    const distribution = await this.distributionsService.findOne({
      id: distributionId,
      organizationId: organizationId,
      platform,
      status: PublishStatus.SCHEDULED,
    });

    if (!distribution) {
      this.loggerService.warn(
        `${url} distribution not found or not scheduled`,
        {
          distributionId,
        },
      );
      return {
        chatId: '',
        contentType: DistributionContentType.TEXT,
        distributionId,
        organizationId,
        skipped: true,
      };
    }

    const deliveryOrganizationId = distribution.organizationId;
    const brandId = distribution.brandId ?? undefined;
    // Which account was chosen when the send was scheduled — a brand may
    // hold several Telegram bots, and the schedule picked one of them.
    const credentialId = distribution.credentialId;
    const chatId = distribution.chatId;
    const contentType = distribution.contentType;

    if (!deliveryOrganizationId || !chatId || !contentType) {
      throw new Error(
        'Scheduled Telegram distribution is missing required delivery config',
      );
    }

    await this.distributionsService.patch(distribution.id, {
      status: PublishStatus.PUBLISHING,
    });

    return {
      ...(brandId === undefined ? {} : { brandId }),
      ...(distribution.caption === undefined || distribution.caption === null
        ? {}
        : { caption: distribution.caption }),
      chatId,
      contentType: contentType as DistributionContentType,
      ...(credentialId === undefined || credentialId === null
        ? {}
        : { credentialId }),
      distributionId: distribution.id.toString(),
      ...(distribution.mediaUrl === undefined || distribution.mediaUrl === null
        ? {}
        : { mediaUrl: distribution.mediaUrl }),
      organizationId: deliveryOrganizationId,
      ...(distribution.text === undefined || distribution.text === null
        ? {}
        : { text: distribution.text }),
      userId: distribution.userId,
    };
  }

  private async resolveScheduledCredential(
    delivery: TelegramDeliveryContext,
  ): Promise<{ ready?: boolean }> {
    if (delivery.skipped) return {};
    await this.resolveScheduledTarget(delivery);
    return { ready: true };
  }

  private async sendScheduled(
    delivery: TelegramDeliveryContext,
    credential: { ready?: boolean },
  ): Promise<{ skipped?: boolean; telegramMessageId?: string }> {
    if (delivery.skipped) return { skipped: true };
    if (!credential.ready) throw new Error('Telegram credential is missing');
    const target = await this.resolveScheduledTarget(delivery);
    const { messageId } = await this.telegramBotApi.send(target.botToken, {
      caption: delivery.caption,
      chatId: target.chatId,
      contentType: delivery.contentType,
      mediaUrl: delivery.mediaUrl,
      text: delivery.text,
    });
    return { telegramMessageId: messageId };
  }

  private async finalizeScheduled(
    input: Record<string, unknown>,
  ): Promise<{ delivered: boolean }> {
    const delivery = input.delivery as TelegramDeliveryContext | undefined;
    if (!delivery || delivery.skipped) return { delivered: false };
    const failure = input.failure as { error?: string } | undefined;
    if (failure) {
      await this.distributionsService.markAsFailed(
        delivery.distributionId,
        failure.error ?? 'Unknown error',
      );
      return { delivered: false };
    }
    const result = input.result as { telegramMessageId?: string } | undefined;
    await this.distributionsService.markAsPublished(
      delivery.distributionId,
      result?.telegramMessageId,
    );
    this.loggerService.log('Processed scheduled Telegram distribution', {
      distributionId: delivery.distributionId,
    });
    return { delivered: true };
  }

  private createDistribution(
    options: SendOptions,
    target: TelegramTarget,
    status: PublishStatus,
    scheduledAt?: Date,
  ) {
    return this.distributionsService.createDistribution(
      options.organizationId,
      options.userId,
      {
        brandId: target.brandId,
        caption: options.caption,
        chatId: target.chatId,
        contentType: options.contentType,
        credentialId: target.credentialId,
        mediaUrl: options.mediaUrl,
        text: options.text,
      },
      DistributionPlatform.TELEGRAM,
      status,
      scheduledAt,
    );
  }

  private async resolveRequestedTarget(
    options: SendOptions,
  ): Promise<TelegramTarget> {
    if (options.credentialId && !options.brandId) {
      throw new BadRequestException(
        'A brand is required when selecting a Telegram credential',
      );
    }
    return this.resolveTarget(options);
  }

  /**
   * The send only goes to the chat it was scheduled for, and only while whoever
   * scheduled it may still publish to that brand.
   */
  private async resolveScheduledTarget(
    delivery: TelegramDeliveryContext,
  ): Promise<TelegramTarget> {
    const target = await this.resolveTarget(delivery);
    if (target.chatId !== delivery.chatId) {
      throw new BadRequestException(
        'The scheduled Telegram chat is no longer connected',
      );
    }
    await this.brandAccess.assertDistribution(
      {
        organizationId: delivery.organizationId,
        userId: delivery.userId ?? '',
      },
      target.brandId ?? '',
    );
    return target;
  }

  private async resolveTarget({
    allowedBrandIds,
    brandId,
    credentialId,
    organizationId,
  }: BrandRestrictedCaller & {
    brandId?: string;
    credentialId?: string;
    organizationId: string;
  }): Promise<TelegramTarget> {
    const credential = brandId
      ? await this.credentialsService.resolveBrandAccount({
          brandId,
          credentialId,
          organizationId,
          platform: CredentialPlatform.TELEGRAM,
        })
      : await this.credentialsService.findOneSelect(
          {
            ...(credentialId ? { id: credentialId } : {}),
            ...brandRestrictionWhere({ allowedBrandIds }),
            accessToken: { not: null },
            externalId: { not: null },
            isConnected: true,
            isDeleted: false,
            organizationId,
            platform: CredentialPlatform.TELEGRAM,
          },
          {
            accessToken: true,
            brandId: true,
            externalId: true,
            id: true,
            isConnected: true,
          },
        );

    if (
      !credential?.isConnected ||
      !credential.accessToken ||
      !credential.externalId
    ) {
      throw new BadRequestException(
        'Connect a Telegram bot and its chat before sending',
      );
    }

    return {
      botToken: EncryptionUtil.decrypt(credential.accessToken),
      ...(credential.brandId ? { brandId: credential.brandId } : {}),
      chatId: credential.externalId,
      credentialId: credential.id.toString(),
    };
  }
}
