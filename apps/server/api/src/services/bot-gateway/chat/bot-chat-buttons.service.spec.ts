import type { BotChatPendingCard } from '@api/services/bot-gateway/chat/bot-chat.types';
import { BotChatButtonsService } from '@api/services/bot-gateway/chat/bot-chat-buttons.service';
import type { CacheService } from '@api/services/cache/cache.service';
import { describe, expect, it } from 'vitest';

const card: BotChatPendingCard = {
  actions: [
    {
      action: 'confirm_mutation',
      kind: 'ui_action',
      label: 'Approve',
      payload: { approvalId: 'approval-1' },
    },
    {
      action: 'decline_mutation',
      kind: 'ui_action',
      label: 'Decline',
      payload: { approvalId: 'approval-1' },
    },
  ],
  contextVersion: 1,
  linkId: 'link-1',
  organizationId: 'org-1',
  threadId: 'thread-1',
  userId: 'user-1',
};

function setup(isCacheUp = true) {
  const entries = new Map<string, unknown>();
  const cache = {
    get: async (key: string) => entries.get(key) ?? null,
    getdel: async (key: string) => {
      const value = entries.get(key) ?? null;
      entries.delete(key);
      return value;
    },
    set: async (key: string, value: unknown) => {
      if (isCacheUp) entries.set(key, value);
      return isCacheUp;
    },
  };
  return new BotChatButtonsService(cache as unknown as CacheService);
}

describe('BotChatButtonsService', () => {
  it('sends only a short token and finds the action behind it', async () => {
    const service = setup();

    const [approve, decline] = await service.save(card);

    expect(approve?.label).toBe('Approve');
    expect(approve?.data).not.toContain('approval-1');
    // Telegram allows 64 bytes.
    expect(Buffer.byteLength(decline?.data ?? '')).toBeLessThanOrEqual(64);
    const target = service.read(decline?.data ?? '');
    expect(target?.index).toBe(1);
    expect(await service.take(target?.token ?? '')).toEqual(card);
  });

  it('gives a card to one press only, until it is put back', async () => {
    const service = setup();
    const [button] = await service.save(card);
    const token = service.read(button?.data ?? '')?.token ?? '';

    expect(await service.take(token)).toEqual(card);
    expect(await service.take(token)).toBeNull();

    await service.restore(token, card);
    expect(await service.take(token)).toEqual(card);
  });

  it('lets a card be read without using it', async () => {
    const service = setup();
    const [button] = await service.save(card);
    const token = service.read(button?.data ?? '')?.token ?? '';

    expect(await service.peek(token)).toEqual(card);
    expect(await service.take(token)).toEqual(card);
    expect(await service.peek(token)).toBeNull();
  });

  it('shows no button that could not be kept', async () => {
    expect(await setup(false).save(card)).toEqual([]);
    expect(await setup().save({ ...card, actions: [] })).toEqual([]);
  });

  it.each(['', 'short:0', 'abcdefghijkl', 'abcdefghijkl:x', 'a:b:c'])(
    'does not read %j as a press',
    (data) => {
      expect(setup().read(data)).toBeNull();
    },
  );
});
