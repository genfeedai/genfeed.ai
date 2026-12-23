import { IntegrationPlatform, IntegrationStatus } from '@genfeedai/contracts';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

import {
  BaseBotManager,
  type BotManagerEventSource,
  type BotManagerLogger,
} from './base-bot-manager';
import { INTEGRATION_EVENTS, REDIS_EVENTS } from './constants';
import type { OrgIntegration } from './types';

/**
 * Concrete implementation for testing the abstract BaseBotManager.
 */
class TestBotManager extends BaseBotManager<{ id: string; token: string }> {
  initializeCalled = false;
  shutdownCalled = false;
  destroyedInstances: Array<{ id: string; token: string }> = [];
  /** Stands in for the internal API lookup each bot service provides. */
  readonly loadIntegrationMock = vi.fn<
    (integrationId: string) => Promise<OrgIntegration | null>
  >(async () => null);
  protected readonly platformName = 'Test';

  constructor(logger: BotManagerLogger) {
    super(logger);
  }

  async initialize(): Promise<void> {
    this.initializeCalled = true;
  }

  async shutdown(): Promise<void> {
    this.shutdownCalled = true;
  }

  async createBotInstance(
    integration: OrgIntegration,
  ): Promise<{ id: string; token: string }> {
    return { id: integration.id, token: integration.botToken };
  }

  async destroyBotInstance(botInstance: {
    id: string;
    token: string;
  }): Promise<void> {
    this.destroyedInstances.push(botInstance);
  }

  protected loadIntegration(
    integrationId: string,
  ): Promise<OrgIntegration | null> {
    return this.loadIntegrationMock(integrationId);
  }

  subscribe(source: BotManagerEventSource): Promise<void> {
    return this.subscribeToIntegrationEvents(
      source,
      IntegrationPlatform.TELEGRAM,
    );
  }

  /** Expose protected bots map for assertions. */
  getBotsMap(): Map<string, { id: string; token: string }> {
    return this.bots;
  }

  /** Expose the protected security boundary for focused assertions. */
  sanitizeError(error: unknown): Record<string, unknown> {
    return this.sanitizeErrorForLog(error);
  }
}

function createIntegration(
  overrides: Partial<OrgIntegration> = {},
): OrgIntegration {
  return {
    botToken: 'tok-abc',
    config: {},
    createdAt: new Date('2026-01-01'),
    id: 'int-1',
    orgId: 'org-1',
    platform: 'TELEGRAM',
    status: 'ACTIVE',
    updatedAt: new Date('2026-01-01'),
    ...overrides,
  };
}

describe('BaseBotManager', () => {
  let manager: TestBotManager;
  let mockLogger: {
    debug: Mock<BotManagerLogger['debug']>;
    error: Mock<BotManagerLogger['error']>;
    log: Mock<BotManagerLogger['log']>;
    warn: Mock<BotManagerLogger['warn']>;
  };

  beforeEach(() => {
    mockLogger = {
      debug: vi.fn(),
      error: vi.fn(),
      log: vi.fn(),
      warn: vi.fn(),
    };
    manager = new TestBotManager(mockLogger);
  });

  describe('sanitizeErrorForLog', () => {
    it('allows only diagnostic fields from request errors', () => {
      const error = Object.assign(new Error('Request failed'), {
        code: 'ERR_BAD_REQUEST',
        config: {
          headers: { Authorization: 'Bearer telegram-bot-token' },
          url: 'https://api.telegram.org/bottelegram-bot-token/getMe',
        },
        response: {
          data: { token: 'telegram-bot-token' },
          status: 401,
          statusText: 'Unauthorized',
        },
      });

      expect(manager.sanitizeError(error)).toEqual({
        code: 'ERR_BAD_REQUEST',
        message: 'Request failed',
        status: 401,
        statusText: 'Unauthorized',
      });
    });

    it('redacts credentials embedded in safe diagnostic strings', () => {
      expect(
        manager.sanitizeError(
          new Error('Telegram failed with Authorization: Bearer secret-token'),
        ),
      ).toEqual({
        code: undefined,
        message: 'Telegram failed with Authorization: [REDACTED] [REDACTED]',
        status: undefined,
        statusText: undefined,
      });
    });

    it('redacts Telegram bot tokens embedded in request URLs', () => {
      const token = ['123456789', 'AAABCDEFGHIJKLMNOPQRSTUVWXYZ123456789'].join(
        ':',
      );

      const sanitized = manager.sanitizeError(
        new Error(
          `Request failed at https://api.telegram.org/bot${token}/getMe`,
        ),
      );

      expect(sanitized.message).toBe(
        'Request failed at https://api.telegram.org/bot[REDACTED]/getMe',
      );
      expect(JSON.stringify(sanitized)).not.toContain(token);
    });
  });

  describe('addIntegration', () => {
    it('should create a bot instance and store it in the bots map', async () => {
      const integration = createIntegration();

      await manager.addIntegration(integration);

      expect(manager.getBotsMap().size).toBe(1);
      expect(manager.getBotsMap().get('int-1')).toEqual({
        id: 'int-1',
        token: 'tok-abc',
      });
    });

    it('should log the addition', async () => {
      const integration = createIntegration();

      await manager.addIntegration(integration);

      expect(mockLogger.log).toHaveBeenCalledWith(
        'Adding integration int-1 for org org-1',
      );
      expect(mockLogger.log).toHaveBeenCalledWith(
        'Successfully added integration int-1',
      );
    });

    it('should delegate to updateIntegration when integration already exists', async () => {
      const integration = createIntegration();
      await manager.addIntegration(integration);

      const updatedIntegration = createIntegration({ botToken: 'tok-new' });
      await manager.addIntegration(updatedIntegration);

      expect(mockLogger.warn).toHaveBeenCalledWith(
        'Integration int-1 already exists, updating instead',
      );
      expect(manager.getBotsMap().get('int-1')).toEqual({
        id: 'int-1',
        token: 'tok-new',
      });
    });

    it('should throw and log error when createBotInstance fails', async () => {
      const integration = createIntegration();
      const error = new Error('creation failed');
      vi.spyOn(manager, 'createBotInstance').mockRejectedValueOnce(error);

      await expect(manager.addIntegration(integration)).rejects.toThrow(
        'creation failed',
      );
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Failed to add integration int-1:',
        {
          code: undefined,
          message: 'creation failed',
          status: undefined,
          statusText: undefined,
        },
      );
    });
  });

  describe('updateIntegration', () => {
    it('should remove existing bot and add new one', async () => {
      const integration = createIntegration();
      await manager.addIntegration(integration);

      const updated = createIntegration({ botToken: 'tok-updated' });
      await manager.updateIntegration(updated);

      expect(manager.destroyedInstances).toHaveLength(1);
      expect(manager.getBotsMap().get('int-1')).toEqual({
        id: 'int-1',
        token: 'tok-updated',
      });
    });

    it('should throw and log error on failure', async () => {
      const integration = createIntegration();
      const error = new Error('update failed');
      vi.spyOn(manager, 'removeIntegration').mockRejectedValueOnce(error);

      await expect(manager.updateIntegration(integration)).rejects.toThrow(
        'update failed',
      );
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Failed to update integration int-1:',
        {
          code: undefined,
          message: 'update failed',
          status: undefined,
          statusText: undefined,
        },
      );
    });
  });

  describe('removeIntegration', () => {
    it('should destroy and delete an existing bot', async () => {
      const integration = createIntegration();
      await manager.addIntegration(integration);

      await manager.removeIntegration('int-1');

      expect(manager.getBotsMap().size).toBe(0);
      expect(manager.destroyedInstances).toHaveLength(1);
      expect(manager.destroyedInstances[0]).toEqual({
        id: 'int-1',
        token: 'tok-abc',
      });
    });

    it('should warn when integration is not found', async () => {
      await manager.removeIntegration('non-existent');

      expect(mockLogger.warn).toHaveBeenCalledWith(
        'Integration non-existent not found',
      );
    });

    it('should throw and log error when destroyBotInstance fails', async () => {
      const integration = createIntegration();
      await manager.addIntegration(integration);

      const error = new Error('destroy failed');
      vi.spyOn(manager, 'destroyBotInstance').mockRejectedValueOnce(error);

      await expect(manager.removeIntegration('int-1')).rejects.toThrow(
        'destroy failed',
      );
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Failed to remove integration int-1:',
        {
          code: undefined,
          message: 'destroy failed',
          status: undefined,
          statusText: undefined,
        },
      );
    });
  });

  describe('getActiveCount', () => {
    it('should return 0 when no bots are registered', () => {
      expect(manager.getActiveCount()).toBe(0);
    });

    it('should return the number of active bots', async () => {
      await manager.addIntegration(createIntegration({ id: 'int-1' }));
      await manager.addIntegration(createIntegration({ id: 'int-2' }));

      expect(manager.getActiveCount()).toBe(2);
    });

    it('should decrease after removal', async () => {
      await manager.addIntegration(createIntegration({ id: 'int-1' }));
      await manager.addIntegration(createIntegration({ id: 'int-2' }));
      await manager.removeIntegration('int-1');

      expect(manager.getActiveCount()).toBe(1);
    });
  });

  describe('handleRedisEvent', () => {
    function handle(event: string, integrationId = 'int-1'): Promise<void> {
      return manager.handleRedisEvent(event, {
        integrationId,
        orgId: 'org-1',
        platform: 'TELEGRAM',
      });
    }

    it('should start a bot from the loaded integration on INTEGRATION_CREATED', async () => {
      manager.loadIntegrationMock.mockResolvedValueOnce(createIntegration());

      await handle(REDIS_EVENTS.INTEGRATION_CREATED);

      expect(manager.loadIntegrationMock).toHaveBeenCalledWith('int-1');
      expect(manager.getBotsMap().get('int-1')).toEqual({
        id: 'int-1',
        token: 'tok-abc',
      });
    });

    it('should replace the running bot on INTEGRATION_UPDATED', async () => {
      await manager.addIntegration(createIntegration());
      manager.loadIntegrationMock.mockResolvedValueOnce(
        createIntegration({ botToken: 'tok-new' }),
      );

      await handle(REDIS_EVENTS.INTEGRATION_UPDATED);

      expect(manager.destroyedInstances).toEqual([
        { id: 'int-1', token: 'tok-abc' },
      ]);
      expect(manager.getBotsMap().get('int-1')).toEqual({
        id: 'int-1',
        token: 'tok-new',
      });
    });

    it.each([IntegrationStatus.PAUSED, IntegrationStatus.ERROR])(
      'should stop the running bot when an update leaves it %s',
      async (status) => {
        await manager.addIntegration(createIntegration());
        manager.loadIntegrationMock.mockResolvedValueOnce(
          createIntegration({ status }),
        );

        await handle(REDIS_EVENTS.INTEGRATION_UPDATED);

        expect(manager.destroyedInstances).toEqual([
          { id: 'int-1', token: 'tok-abc' },
        ]);
        expect(manager.getActiveCount()).toBe(0);
      },
    );

    it('should not start a bot for an integration that is no longer active', async () => {
      manager.loadIntegrationMock.mockResolvedValueOnce(
        createIntegration({ status: IntegrationStatus.PAUSED }),
      );

      await handle(REDIS_EVENTS.INTEGRATION_CREATED);

      expect(manager.getActiveCount()).toBe(0);
    });

    it.each([
      REDIS_EVENTS.INTEGRATION_CREATED,
      REDIS_EVENTS.INTEGRATION_UPDATED,
    ])(
      'should leave bots untouched when %s loads an unusable payload',
      async (event) => {
        await manager.addIntegration(createIntegration({ id: 'int-2' }));

        await handle(event);

        expect(manager.getActiveCount()).toBe(1);
        expect(manager.destroyedInstances).toHaveLength(0);
        expect(mockLogger.warn).toHaveBeenCalledWith(
          'Unable to normalize Test integration payload: int-1',
        );
      },
    );

    it.each([
      [REDIS_EVENTS.INTEGRATION_CREATED, 'add'],
      [REDIS_EVENTS.INTEGRATION_UPDATED, 'update'],
    ])(
      'should keep the running bot and log when %s cannot load',
      async (event, verb) => {
        await manager.addIntegration(createIntegration());
        manager.loadIntegrationMock.mockRejectedValueOnce(
          new Error('fetch failed'),
        );

        await expect(handle(event)).resolves.toBeUndefined();

        expect(manager.getActiveCount()).toBe(1);
        expect(mockLogger.error).toHaveBeenCalledWith(
          `Failed to fetch and ${verb} integration int-1:`,
          {
            code: undefined,
            message: 'fetch failed',
            status: undefined,
            statusText: undefined,
          },
        );
      },
    );

    it('should remove the bot on INTEGRATION_DELETED', async () => {
      await manager.addIntegration(createIntegration());

      await handle(REDIS_EVENTS.INTEGRATION_DELETED);

      expect(manager.getActiveCount()).toBe(0);
    });

    it('should warn on unknown event type', async () => {
      await handle('unknown:event');

      expect(mockLogger.warn).toHaveBeenCalledWith(
        'Unknown Redis event: unknown:event',
      );
    });

    it('should catch and log errors without throwing', async () => {
      await manager.addIntegration(createIntegration());
      vi.spyOn(manager, 'destroyBotInstance').mockRejectedValueOnce(
        new Error('destroy failed'),
      );

      await expect(
        handle(REDIS_EVENTS.INTEGRATION_DELETED),
      ).resolves.toBeUndefined();

      expect(mockLogger.error).toHaveBeenCalledWith(
        `Failed to handle Redis event ${REDIS_EVENTS.INTEGRATION_DELETED}:`,
        {
          code: undefined,
          message: 'destroy failed',
          status: undefined,
          statusText: undefined,
        },
      );
    });
  });

  describe('subscribeToIntegrationEvents', () => {
    let handlers: Map<string, Array<(data: unknown) => void>>;
    let source: BotManagerEventSource;

    function publish(event: string, data: unknown): void {
      for (const handler of handlers.get(event) ?? []) handler(data);
    }

    beforeEach(() => {
      handlers = new Map();
      source = {
        subscribe: async (channel, handler) => {
          handlers.set(channel, [...(handlers.get(channel) ?? []), handler]);
        },
      };
    });

    it('should follow each integration event once across repeated calls', async () => {
      await manager.subscribe(source);
      await manager.subscribe(source);

      expect(
        [...handlers].map(([channel, list]) => [channel, list.length]),
      ).toEqual(INTEGRATION_EVENTS.map((event) => [event, 1]));
    });

    it('should apply a published event for its own platform', async () => {
      manager.loadIntegrationMock.mockResolvedValue(createIntegration());
      await manager.subscribe(source);

      publish(REDIS_EVENTS.INTEGRATION_CREATED, {
        integrationId: 'int-1',
        orgId: 'org-1',
        platform: 'TELEGRAM',
      });

      await vi.waitFor(() => expect(manager.getActiveCount()).toBe(1));
    });

    it.each([
      [
        'another platform',
        { integrationId: 'int-1', orgId: 'org-1', platform: 'SLACK' },
      ],
      ['a payload without an integration id', { platform: 'TELEGRAM' }],
      ['a non-object payload', 'int-1'],
    ])('should ignore %s', async (_label, data) => {
      await manager.subscribe(source);

      publish(REDIS_EVENTS.INTEGRATION_CREATED, data);

      expect(manager.loadIntegrationMock).not.toHaveBeenCalled();
    });
  });
});
