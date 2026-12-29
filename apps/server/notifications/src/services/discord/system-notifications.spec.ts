import type { AddressInfo } from 'node:net';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { LoggerService } from '@libs/logger/logger.service';
import { discordWebhookUrl } from '@libs/security/discord-webhook-url';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@notifications/config/config.service';
import { DiscordService } from '@notifications/services/discord/discord.service';
import type { DiscordBotService } from '@notifications/services/discord/discord-bot.service';
import {
  discordMessage,
  validateSystemEvent,
} from '@notifications/services/discord/system-notification.util';
import { SystemNotificationsController } from '@notifications/services/discord/system-notifications.controller';
import { ResendService } from '@notifications/services/resend/resend.service';
import type { NotificationRuntimeSettingsService } from '@notifications/services/runtime-settings/notification-runtime-settings.service';
import { TelegramService } from '@notifications/services/telegram/telegram.service';
import { afterEach, describe, expect, it, vi } from 'vitest';

const event = {
  version: 1,
  id: 'user.created/u1',
  type: 'user.created',
  occurredAt: '2026-09-23T12:00:00Z',
  data: { objectId: 'u1', email: '@everyone@example.com' },
};
function service() {
  return new DiscordService(
    {} as NotificationRuntimeSettingsService,
    asConfigService({
      get: () => undefined,
      isDiscordEnabled: () => false,
    }),
    createMockLogger(),
    {} as DiscordBotService,
  );
}
afterEach(() => vi.unstubAllGlobals());
describe('standalone system notification delivery', () => {
  it('validates payloads, strips unknown fields and prevents mentions', () => {
    expect(
      validateSystemEvent({
        ...event,
        data: { ...event.data, secret: 'private' },
      }).data,
    ).toEqual(event.data);
    expect(() =>
      validateSystemEvent({ ...event, id: '', data: { objectId: 'u1' } }),
    ).toThrow();
    expect(discordMessage(validateSystemEvent(event)).allowed_mentions).toEqual(
      { parse: [] },
    );
    const free = validateSystemEvent({
      ...event,
      type: 'credits.purchased',
      data: { objectId: 'cs_1', amountMinor: 0, currency: 'usd' },
    });
    expect(discordMessage(free).embeds[0].title).toContain('Free redemption');
  });
  it.each([
    ['huf', 100_000, 'HUF\u00a01,000'],
    ['cop', 100_000, 'COP\u00a01,000'],
    ['jpy', 1_000, '¥1,000'],
    ['kwd', 1_000, 'KWD\u00a01.000'],
    ['usd', 1_000, '$10.00'],
  ])(
    'reads a %s amount in Stripe minor units',
    (currency, amountMinor, shown) => {
      const paid = validateSystemEvent({
        ...event,
        type: 'credits.purchased',
        data: { objectId: 'cs_1', amountMinor, currency },
      });

      expect(discordMessage(paid).embeds[0].fields).toContainEqual({
        name: 'Amount collected',
        value: shown,
      });
    },
  );

  it('rejects non-Discord destinations and does not send when unconfigured', async () => {
    for (const url of [
      'https://discord.com.evil.example/api/webhooks/123/token',
      'http://discord.com/api/webhooks/123/token',
      'https://127.0.0.1/api/webhooks/123/token',
      'https://user@discord.com/api/webhooks/123/token',
    ])
      expect(discordWebhookUrl(url)).toBeNull();
    vi.stubGlobal('fetch', vi.fn());
    await expect(
      service().sendSystemNotification(validateSystemEvent(event), ''),
    ).rejects.toThrow('not configured');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('acknowledges provider acceptance and reports retryable failures without leaking credentials', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('', { status: 200 })),
    );
    await service().sendSystemNotification(
      validateSystemEvent(event),
      'https://discord.com/api/webhooks/123/secret',
    );
    expect(fetch).toHaveBeenCalledWith(
      expect.objectContaining({
        hostname: 'discord.com',
        search: '?wait=true',
      }),
      expect.objectContaining({ redirect: 'error' }),
    );
    vi.mocked(fetch).mockRejectedValue(
      new Error('https://discord.com/api/webhooks/123/secret'),
    );
    await expect(
      service().sendSystemNotification(
        validateSystemEvent(event),
        'https://discord.com/api/webhooks/123/secret',
      ),
    ).rejects.toThrow('System notification delivery failed');
  });
  it('answers authorized malformed bodies with 400 before any delivery', async () => {
    const sendSystemNotification = vi.fn();
    const sendChannelTest = vi.fn();
    const module = await Test.createTestingModule({
      controllers: [SystemNotificationsController],
      providers: [
        { provide: TelegramService, useValue: { sendSystemMessage: vi.fn() } },
        { provide: ResendService, useValue: { sendEmail: vi.fn() } },
        {
          provide: DiscordService,
          useValue: { sendSystemNotification, sendChannelTest },
        },
        {
          provide: ConfigService,
          useValue: { get: () => 'deployment-key', isDevelopment: false },
        },
        { provide: LoggerService, useValue: { warn: vi.fn() } },
      ],
    }).compile();
    const app: INestApplication = module.createNestApplication();
    await app.listen(0, '127.0.0.1');
    const base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/internal/system-notifications`;
    const post = (path: string, body: string) =>
      fetch(`${base}${path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer deployment-key',
        },
        body,
      });
    try {
      for (const body of [
        '{}',
        '[]',
        JSON.stringify({ event, target: {}, idempotencyKey: 'bad key!' }),
        JSON.stringify({ event: { ...event, type: 'nope' }, target: {} }),
      ])
        expect((await post('', body)).status).toBe(400);
      for (const body of ['{}', '[]', JSON.stringify({ channel: 'unknown' })])
        expect((await post('/discord-channel-test', body)).status).toBe(400);
      expect(sendSystemNotification).not.toHaveBeenCalled();
      expect(sendChannelTest).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });
  it('requires the deployment internal credential for status and delivery', async () => {
    const sendSystemNotification = vi.fn();
    const module = await Test.createTestingModule({
      controllers: [SystemNotificationsController],
      providers: [
        { provide: TelegramService, useValue: { sendSystemMessage: vi.fn() } },
        { provide: ResendService, useValue: { sendEmail: vi.fn() } },
        {
          provide: DiscordService,
          useValue: {
            sendSystemNotification,
            systemNotificationStatus: () => ({ webhookConfigured: true }),
          },
        },
        {
          provide: ConfigService,
          useValue: { get: () => 'deployment-key', isDevelopment: false },
        },
        { provide: LoggerService, useValue: { warn: vi.fn() } },
      ],
    }).compile();
    const app: INestApplication = module.createNestApplication();
    await app.listen(0, '127.0.0.1');
    const base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/internal/system-notifications`;
    try {
      expect((await fetch(base)).status).toBe(401);
      expect(
        (
          await fetch(base, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              event,
              target: {
                provider: 'discord',
                webhookUrl: 'https://discord.com/api/webhooks/123/secret',
              },
              idempotencyKey: 'system/test',
            }),
          })
        ).status,
      ).toBe(401);
      expect(
        (
          await fetch(base, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: 'Bearer deployment-key',
            },
            body: JSON.stringify({
              event,
              target: {
                provider: 'discord',
                webhookUrl: 'https://discord.com/api/webhooks/123/secret',
              },
              idempotencyKey: 'system/test',
            }),
          })
        ).status,
      ).toBe(200);

      expect(sendSystemNotification).toHaveBeenCalledOnce();
    } finally {
      await app.close();
    }
  });
});
