import { TelegramGroupConnectService } from '@api/services/bot-gateway/services/telegram-group-connect.service';
import {
  TelegramApiError,
  type TelegramBotApiService,
} from '@api/services/integrations/telegram/services/telegram-bot-api.service';
import type { TelegramGroupLinkService } from '@api/services/integrations/telegram/services/telegram-group-link.service';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { describe, expect, it } from 'vitest';

const CODE = 'a'.repeat(32);
const start = {
  chatId: '-100123',
  code: CODE,
  senderId: '99',
  title: 'Acme Team',
};

/** A group whose sender has `status`, and one unspent code. */
function build(status: string | Error) {
  const unspentCodes = new Set([CODE]);
  const connectedChats: unknown[] = [];
  const groupLinks = {
    isLinkCode: (value: string) => value.length >= 16,
    linkChat: async (code: string, chat: unknown) => {
      if (!unspentCodes.delete(code)) return null;
      connectedChats.push(chat);
      return { brandLabel: 'Acme' };
    },
  };
  const telegramApi = {
    getChatMember: async () => {
      if (status instanceof Error) throw status;
      return { status };
    },
  };
  return {
    connectedChats,
    service: new TelegramGroupConnectService(
      asConfigService({ get: () => '123:abc' }),
      createMockLogger(),
      telegramApi as unknown as TelegramBotApiService,
      groupLinks as unknown as TelegramGroupLinkService,
    ),
    unspentCodes,
  };
}

describe('TelegramGroupConnectService', () => {
  it.each(['creator', 'administrator'])(
    'connects the group for its %s',
    async (status) => {
      const { connectedChats, service } = build(status);

      expect(await service.connect(start)).toBe(
        'Connected. Posts for Acme can now go to this group.',
      );
      expect(connectedChats).toEqual([
        { id: '-100123', title: 'Acme Team', username: undefined },
      ]);
    },
  );

  it.each(['member', 'restricted', 'left', 'kicked'])(
    'refuses a sender who is %s and keeps the code usable',
    async (status) => {
      const { connectedChats, service, unspentCodes } = build(status);

      expect(await service.connect(start)).toBe(
        'Only a group admin can connect this group to Genfeed.',
      );
      expect(connectedChats).toEqual([]);
      expect(unspentCodes.has(CODE)).toBe(true);
    },
  );

  it('asks for admin rights when Telegram will not name the sender', async () => {
    const { service, unspentCodes } = build(
      new TelegramApiError('refused', 'rejected', 400),
    );

    expect(await service.connect(start)).toContain(
      'Make Genfeed an admin of the group',
    );
    expect(unspentCodes.has(CODE)).toBe(true);
  });

  it('fails on a temporary error, so Telegram sends the message again', async () => {
    const { service, unspentCodes } = build(
      new TelegramApiError('down', 'unavailable', 502),
    );

    await expect(service.connect(start)).rejects.toThrow('down');
    expect(unspentCodes.has(CODE)).toBe(true);
  });

  it('says when the link was already used', async () => {
    const { service } = build('creator');
    await service.connect(start);

    expect(await service.connect(start)).toContain(
      'expired or was already used',
    );
  });

  it('stays silent when the argument is not a code', async () => {
    const { service } = build('creator');

    expect(await service.connect({ ...start, code: 'help' })).toBeNull();
  });
});
