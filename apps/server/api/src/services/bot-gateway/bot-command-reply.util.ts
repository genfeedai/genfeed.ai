import type {
  IBotPlatformAdapter,
  IBotResponse,
} from '@genfeedai/contracts/interfaces';
import { traced } from '@libs/tracing/traced';

/** Sends what a typed command answered to the chat it came from. */
export const sendBotCommandReply = traced(
  'sendBotCommandReply',
  async (
    adapter: IBotPlatformAdapter,
    remoteUserId: string,
    response: IBotResponse,
  ): Promise<void> => {
    if (response.type === 'media' && response.mediaUrl && response.mediaType) {
      await adapter.sendFollowupMedia(
        '',
        remoteUserId,
        response.mediaUrl,
        response.mediaType,
        response.message,
      );
      return;
    }
    await adapter.sendFollowupMessage(
      '',
      remoteUserId,
      response.message || 'Command processed',
      response.link,
    );
  },
);
