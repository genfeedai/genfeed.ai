import { EvaluationsService } from '@api/collections/evaluations/services/evaluations.service';
import { type IngredientDocument } from '@api/collections/ingredients/schemas/ingredient.schema';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import { IngredientNotificationOwnerService } from '@api/endpoints/webhooks/services/ingredient-notification-owner.service';
import { StoryboardNotificationContextService } from '@api/endpoints/webhooks/services/storyboard-notification-context.service';
import { BotCallbackResponderService } from '@api/services/bot-gateway/services/bot-callback-responder.service';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { EvaluationType, IngredientCategory } from '@genfeedai/contracts';
import type {
  IIngredientNotificationOwner,
  IStoryboardNotificationContext,
} from '@genfeedai/contracts/interfaces';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import { Injectable, Optional } from '@nestjs/common';

@Traced()
@Injectable()
export class PostProcessingOrchestratorService {
  private readonly logContext = 'PostProcessingOrchestratorService';

  constructor(
    private readonly botCallbackResponder: BotCallbackResponderService,
    private readonly configService: ConfigService,
    private readonly organizationSettingsService: OrganizationSettingsService,
    private readonly loggerService: LoggerService,
    @Optional() private readonly evaluationsService?: EvaluationsService,
    @Optional() private readonly mediaIssuer?: AuthorizedMediaUrlService,
    @Optional()
    private readonly storyboardContext?: StoryboardNotificationContextService,
    @Optional()
    private readonly notificationOwner?: IngredientNotificationOwnerService,
  ) {}

  /**
   * URL a downstream consumer (bot follow-up, thumbnailer, operator card)
   * fetches a freshly generated ingredient from: a short-lived grant when
   * authorized delivery is on, the canonical URL otherwise. It never falls
   * back to the canonical URL once delivery is authorized.
   */
  async authorizeProcessingUrl(
    organizationId: string | null | undefined,
    ingredientId: string,
    canonicalUrl: string,
  ): Promise<string> {
    if (!this.configService.isAuthorizedMediaDeliveryEnabled)
      return canonicalUrl;
    if (!organizationId || !this.mediaIssuer)
      throw new Error('Authorized media issuer is unavailable');
    const url = (
      await this.mediaIssuer.issueServerPublish(organizationId, [ingredientId])
    ).get(ingredientId);
    if (!url) throw new Error('The ingredient has no authorized media URL');
    return url;
  }

  /**
   * The storyboard a generated still or video belongs to, when it is one: its
   * Discord notification goes to that storyboard's thread.
   */
  async findStoryboardContext(
    ingredient: Parameters<StoryboardNotificationContextService['find']>[0],
  ): Promise<IStoryboardNotificationContext | null> {
    return (await this.storyboardContext?.find(ingredient)) ?? null;
  }

  /** Who ran a generation and what their wallet holds, for the operator card. */
  async findNotificationOwner(
    ingredient: Parameters<IngredientNotificationOwnerService['find']>[0],
  ): Promise<IIngredientNotificationOwner | undefined> {
    return this.notificationOwner?.find(ingredient);
  }

  /**
   * Notify bot gateway if this was a bot-triggered generation.
   * Fire-and-forget — does not block caller.
   */
  notifyBotGatewayIfNeeded(
    ingredientId: string,
    category: IngredientCategory,
    organizationId?: string | null,
  ): void {
    void (async () => {
      try {
        const mediaType =
          category === IngredientCategory.IMAGE ? 'image' : 'video';
        const resultUrl = await this.authorizeProcessingUrl(
          organizationId,
          ingredientId,
          `${this.configService.ingredientsEndpoint}/${mediaType}s/${ingredientId}`,
        );

        await this.botCallbackResponder.sendCompletionResponse(
          ingredientId,
          resultUrl,
          mediaType,
        );
      } catch (error: unknown) {
        this.loggerService.error(
          `${this.logContext} notifyBotGatewayIfNeeded failed`,
          error,
        );
      }
    })();
  }

  notifyBotGatewayFailureIfNeeded(
    ingredientId: string,
    errorMessage: string,
  ): void {
    setImmediate(() => {
      this.botCallbackResponder
        .sendErrorResponse(ingredientId, errorMessage)
        .catch((error: unknown) => {
          this.loggerService.error(
            `${this.logContext} bot failure notification failed`,
            error,
          );
        });
    });
  }

  /**
   * Trigger auto-evaluation if enabled for the organization.
   * Runs in background to not block webhook response.
   */
  triggerAutoEvaluationIfEnabled(ingredient: IngredientDocument): void {
    setImmediate(() => {
      this.triggerAutoEvaluationAsync(ingredient).catch((error: unknown) => {
        this.loggerService.error(`${this.logContext} auto-evaluation failed`, {
          error: getErrorMessage(error),
          ingredientId: ingredient.id,
        });
      });
    });
  }

  private async triggerAutoEvaluationAsync(
    ingredient: IngredientDocument,
  ): Promise<void> {
    if (!this.evaluationsService) {
      this.loggerService.debug(
        `${this.logContext} EvaluationsService not available`,
        { ingredientId: ingredient.id },
      );
      return;
    }

    // Fail closed before issuing a tenant-scoped lookup without its scalar FK.
    const organizationId = ingredient.organizationId;

    if (!organizationId) {
      this.loggerService.error(
        `${this.logContext} ingredient is missing an organization id`,
        { ingredientId: ingredient.id },
      );
      return;
    }

    const orgSettings = await this.organizationSettingsService.findOneSelect(
      { organizationId: organizationId },
      { isAutoEvaluateEnabled: true },
    );

    if (!orgSettings?.isAutoEvaluateEnabled) {
      this.loggerService.debug(`${this.logContext} auto-evaluate disabled`, {
        ingredientId: ingredient.id,
        organizationId,
      });
      return;
    }

    const supportedCategories = [
      IngredientCategory.IMAGE,
      IngredientCategory.VIDEO,
    ];

    if (
      !supportedCategories.includes(ingredient.category as IngredientCategory)
    ) {
      this.loggerService.debug(
        `${this.logContext} category not supported for auto-evaluation`,
        {
          category: ingredient.category,
          ingredientId: ingredient.id,
        },
      );
      return;
    }

    const userId = ingredient.userId;
    if (!userId) {
      this.loggerService.warn(
        `${this.logContext} no userId for auto-evaluation`,
        { ingredientId: ingredient.id },
      );
      return;
    }

    const brandId = ingredient.brandId ?? undefined;
    if (!brandId) {
      this.loggerService.debug(
        `${this.logContext} no brandId for auto-evaluation, skipping`,
        { ingredientId: ingredient.id },
      );
      return;
    }

    await this.evaluationsService.evaluateContent(
      ingredient.category as IngredientCategory,
      String(ingredient.id),
      EvaluationType.PRE_PUBLICATION,
      organizationId,
      userId,
      brandId,
    );

    this.loggerService.log(`${this.logContext} auto-evaluation triggered`, {
      category: ingredient.category,
      ingredientId: ingredient.id,
    });
  }
}
