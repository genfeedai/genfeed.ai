import {
  buildBotChatRequestId,
  parseBotChatRequestId,
} from '@api/services/bot-gateway/chat/bot-chat-request-id.util';
import { CredentialPlatform } from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';

describe('bot chat request id', () => {
  it('finds the chat again, whatever its ids contain', () => {
    const address = {
      platform: CredentialPlatform.TELEGRAM,
      remoteUserId: 'a:b/c',
    };

    expect(
      parseBotChatRequestId(buildBotChatRequestId(address, 'm:1')),
    ).toEqual(address);
  });

  it('names the same message the same way and another one differently', () => {
    const address = {
      platform: CredentialPlatform.TELEGRAM,
      remoteUserId: '42',
    };

    expect(buildBotChatRequestId(address, '7')).toBe(
      buildBotChatRequestId(address, '7'),
    );
    expect(buildBotChatRequestId(address, '7')).not.toBe(
      buildBotChatRequestId(address, '8'),
    );
  });

  it.each([
    undefined,
    42,
    '',
    'web-request-1',
    'bot-chat:telegram:42',
    'bot-chat:telegram::7',
    'bot-chat:nowhere:42:7',
    'bot-chat:telegram:42:7:extra',
    'bot-chat:telegram:%E0%A4%A:7',
  ])('reads no chat from %j', (value) => {
    expect(parseBotChatRequestId(value)).toBeNull();
  });
});
