const ADDRESS_START = 'whatsapp:';

/** The fields of Twilio's incoming WhatsApp message that the bot reads */
export interface WhatsappInboundMessage {
  Body?: string;
  /** The id of the reply button that was pressed. */
  ButtonPayload?: string;
  From?: string;
  MessageSid?: string;
  NumMedia?: string;
  ProfileName?: string;
}

export interface WhatsappSender {
  remoteLabel: string;
  /** The phone number, which is also the address to answer. */
  remoteUserId: string;
}

export function readWhatsappSender(body: unknown): WhatsappSender | null {
  const { From: from, ProfileName: name } =
    (body as WhatsappInboundMessage | undefined) ?? {};
  if (!from?.startsWith(ADDRESS_START)) return null;
  const remoteUserId = from.slice(ADDRESS_START.length);
  if (!remoteUserId) return null;
  return {
    remoteLabel: name ? `${name} (${remoteUserId})` : remoteUserId,
    remoteUserId,
  };
}
