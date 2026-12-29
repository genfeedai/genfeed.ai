import {
  type IntegrationPlatform,
  IntegrationStatus,
} from '@genfeedai/contracts';
import { redactSensitiveValue } from '@genfeedai/helpers/security/redact-sensitive-value.helper';
import {
  INTEGRATION_EVENTS,
  type IntegrationEvent,
  isIntegrationEvent,
  REDIS_EVENTS,
} from './constants';
import type { BotManager, OrgIntegration } from './types';

export interface BotManagerLogger {
  debug(message: string, context?: unknown): void;
  error(message: string, trace?: unknown, context?: unknown): void;
  log(message: string, context?: unknown): void;
  warn(message: string, context?: unknown): void;
}

export interface BotManagerEventSource {
  subscribe(
    channel: string,
    handler: (data: unknown) => void,
  ): Promise<unknown>;
}

/**
 * Abstract base class for platform bot managers
 */
export abstract class BaseBotManager<TBotInstance = unknown>
  implements BotManager
{
  protected readonly bots = new Map<string, TBotInstance>();
  private integrationEventsSubscribed = false;

  /** Platform name as it reads in log lines. */
  protected abstract readonly platformName: string;

  protected constructor(protected readonly logger: BotManagerLogger) {}

  abstract initialize(): Promise<void>;
  abstract shutdown(): Promise<void>;
  abstract createBotInstance(
    integration: OrgIntegration,
  ): Promise<TBotInstance>;
  abstract destroyBotInstance(botInstance: TBotInstance): Promise<void>;

  async addIntegration(integration: OrgIntegration): Promise<void> {
    try {
      this.logger.log(
        `Adding integration ${integration.id} for org ${integration.orgId}`,
      );

      if (this.bots.has(integration.id)) {
        this.logger.warn(
          `Integration ${integration.id} already exists, updating instead`,
        );
        await this.updateIntegration(integration);
        return;
      }

      const botInstance = await this.createBotInstance(integration);
      this.bots.set(integration.id, botInstance);

      this.logger.log(`Successfully added integration ${integration.id}`);
    } catch (error) {
      this.logger.error(
        `Failed to add integration ${integration.id}:`,
        this.sanitizeErrorForLog(error),
      );
      throw error;
    }
  }

  async updateIntegration(integration: OrgIntegration): Promise<void> {
    try {
      this.logger.log(
        `Updating integration ${integration.id} for org ${integration.orgId}`,
      );

      // Remove existing bot
      await this.removeIntegration(integration.id);

      // Add updated bot
      await this.addIntegration(integration);

      this.logger.log(`Successfully updated integration ${integration.id}`);
    } catch (error) {
      this.logger.error(
        `Failed to update integration ${integration.id}:`,
        this.sanitizeErrorForLog(error),
      );
      throw error;
    }
  }

  async removeIntegration(integrationId: string): Promise<void> {
    try {
      this.logger.log(`Removing integration ${integrationId}`);

      const botInstance = this.bots.get(integrationId);
      if (botInstance) {
        await this.destroyBotInstance(botInstance);
        this.bots.delete(integrationId);
        this.logger.log(`Successfully removed integration ${integrationId}`);
      } else {
        this.logger.warn(`Integration ${integrationId} not found`);
      }
    } catch (error) {
      this.logger.error(
        `Failed to remove integration ${integrationId}:`,
        this.sanitizeErrorForLog(error),
      );
      throw error;
    }
  }

  getActiveCount(): number {
    return this.bots.size;
  }

  async handleRedisEvent(event: string, data: IntegrationEvent): Promise<void> {
    try {
      this.logger.debug(`Handling Redis event: ${event}`, data);

      switch (event) {
        case REDIS_EVENTS.INTEGRATION_CREATED:
          // Fetch integration details from API and add
          await this.fetchAndAddIntegration(data.integrationId);
          break;

        case REDIS_EVENTS.INTEGRATION_UPDATED:
          // Fetch updated integration details and update
          await this.fetchAndUpdateIntegration(data.integrationId);
          break;

        case REDIS_EVENTS.INTEGRATION_DELETED:
          await this.removeIntegration(data.integrationId);
          break;

        default:
          this.logger.warn(`Unknown Redis event: ${event}`);
      }
    } catch (error) {
      this.logger.error(
        `Failed to handle Redis event ${event}:`,
        this.sanitizeErrorForLog(error),
      );
    }
  }

  /**
   * Reduce errors to useful diagnostics before they cross the logging boundary.
   * Request clients attach credentials to config, headers, and response bodies;
   * those objects must never be handed to a logger, even one with redaction.
   */
  protected sanitizeErrorForLog(error: unknown): Record<string, unknown> {
    let safeError: Record<string, unknown>;

    if (error instanceof Error) {
      const requestError = error as Error & {
        code?: unknown;
        response?: { status?: unknown; statusText?: unknown };
      };
      safeError = {
        code: requestError.code,
        message: error.message,
        status: requestError.response?.status,
        statusText: requestError.response?.statusText,
      };
    } else if (typeof error === 'object' && error !== null) {
      const errorRecord = error as Record<string, unknown>;
      safeError = {
        code: errorRecord.code,
        message: errorRecord.message,
        name: errorRecord.name,
      };
    } else {
      safeError = { raw: String(error) };
    }

    return redactSensitiveValue(safeError) as Record<string, unknown>;
  }

  /** Hot-reload: follow this platform's integration changes, once. */
  protected async subscribeToIntegrationEvents(
    source: BotManagerEventSource,
    platform: IntegrationPlatform,
  ): Promise<void> {
    if (this.integrationEventsSubscribed) {
      return;
    }

    for (const event of INTEGRATION_EVENTS) {
      await source.subscribe(event, (data: unknown) => {
        if (!isIntegrationEvent(data) || data.platform !== platform) {
          return;
        }
        this.handleRedisEvent(event, data).catch((err) =>
          this.logger.error(
            'Failed to handle Redis integration event',
            this.sanitizeErrorForLog(err),
          ),
        );
      });
    }

    this.integrationEventsSubscribed = true;
    this.logger.log(
      `Subscribed to ${this.platformName} integration Redis events`,
    );
  }

  protected async fetchAndAddIntegration(integrationId: string): Promise<void> {
    try {
      const integration = await this.loadUsableIntegration(integrationId);
      if (integration?.status === IntegrationStatus.ACTIVE) {
        await this.addIntegration(integration);
      }
    } catch (error) {
      this.logger.error(
        `Failed to fetch and add integration ${integrationId}:`,
        this.sanitizeErrorForLog(error),
      );
    }
  }

  protected async fetchAndUpdateIntegration(
    integrationId: string,
  ): Promise<void> {
    try {
      const integration = await this.loadUsableIntegration(integrationId);
      if (!integration) {
        return;
      }
      // Startup only loads active integrations, but this lookup returns any
      // status, so pausing one has to stop its bot here.
      if (integration.status === IntegrationStatus.ACTIVE) {
        await this.updateIntegration(integration);
      } else {
        await this.removeIntegration(integrationId);
      }
    } catch (error) {
      this.logger.error(
        `Failed to fetch and update integration ${integrationId}:`,
        this.sanitizeErrorForLog(error),
      );
    }
  }

  private async loadUsableIntegration(
    integrationId: string,
  ): Promise<OrgIntegration | null> {
    const integration = await this.loadIntegration(integrationId);
    if (!integration) {
      this.logger.warn(
        `Unable to normalize ${this.platformName} integration payload: ${integrationId}`,
      );
    }
    return integration;
  }

  protected abstract loadIntegration(
    integrationId: string,
  ): Promise<OrgIntegration | null>;
}
