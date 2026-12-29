import { readRecordOrUndefined } from '@genfeedai/utils/data/extract.util';

const COMMAND_START = '/';

/** One thing a person did in the Messenger chat with Genfeed's Page. */
export interface MessengerInbound {
  /** The same for every delivery of the event. */
  eventId: string;
  kind: 'command' | 'message' | 'press';
  remoteLabel: string;
  /** The person's id for this Page, which is also the address to answer. */
  remoteUserId: string;
  /** What the person wrote, or the data of the button they pressed. */
  text: string;
}

function readText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Reads one `messaging` event of a Page webhook. Null for what the person did
 * not do: echoes of the Page's own messages, deliveries and read receipts.
 *
 * A connect link (`m.me/<page>?ref=<code>`) arrives as the "Get started"
 * button's `/start` with the code beside it when the chat is new, and as a
 * bare referral when the person has written before. Both read as
 * `/start <code>`.
 *
 * @see https://developers.facebook.com/docs/messenger-platform/reference/webhook-events
 */
export function readMessengerInbound(
  rawEvent: unknown,
): MessengerInbound | null {
  const event = readRecordOrUndefined(rawEvent);
  const remoteUserId = readText(readRecordOrUndefined(event?.sender)?.id);
  if (!event || !remoteUserId) return null;
  const person = {
    remoteLabel: `Messenger (…${remoteUserId.slice(-4)})`,
    remoteUserId,
  };
  const fallbackId = `${remoteUserId}:${String(event.timestamp)}`;

  const message = readRecordOrUndefined(event.message);
  if (message) {
    const text = readText(message.text);
    const hasAttachment =
      Array.isArray(message.attachments) && message.attachments.length > 0;
    if (message.is_echo === true || (!text && !hasAttachment)) return null;
    return {
      ...person,
      eventId: readText(message.mid) || fallbackId,
      kind: text.startsWith(COMMAND_START) ? 'command' : 'message',
      text,
    };
  }

  const postback = readRecordOrUndefined(event.postback);
  const referral = readRecordOrUndefined(
    postback ? postback.referral : event.referral,
  );
  const code = readText(referral?.ref);
  const payload = postback ? readText(postback.payload) : code && '/start';
  if (!payload) return null;
  const isCommand = payload.startsWith(COMMAND_START);
  return {
    ...person,
    eventId: readText(postback?.mid) || fallbackId,
    kind: isCommand ? 'command' : 'press',
    text: isCommand && code ? `${payload} ${code}` : payload,
  };
}
