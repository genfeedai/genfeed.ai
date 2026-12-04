import {
  nextId,
  nowSeconds,
  type StripeObject,
  type StripeState,
  type StripeTwinOptions,
} from './state.js';
import { signStripePayload } from './webhook-signature.js';

export const DEFAULT_API_VERSION = '2026-11-18.endive';

/** Records an event and delivers it, signed, to the app's real webhook route. */
export async function emitEvent(
  state: StripeState,
  options: StripeTwinOptions,
  type: string,
  object: StripeObject,
  previousAttributes?: Record<string, unknown>,
): Promise<StripeObject> {
  const event: StripeObject = {
    api_version: options.apiVersion ?? DEFAULT_API_VERSION,
    created: nowSeconds(),
    data: {
      object,
      ...(previousAttributes
        ? { previous_attributes: previousAttributes }
        : {}),
    },
    id: nextId(state, 'event'),
    livemode: false,
    object: 'event',
    pending_webhooks: 1,
    request: { id: null, idempotency_key: null },
    type,
  };
  state.events.push(event);
  await deliverEvent(state, options, event);
  return event;
}

export async function deliverEvent(
  state: StripeState,
  options: StripeTwinOptions,
  event: StripeObject,
): Promise<void> {
  const payload = JSON.stringify(event);
  try {
    const response = await fetch(options.webhookUrl, {
      body: payload,
      headers: {
        'content-type': 'application/json',
        'stripe-signature': signStripePayload(
          payload,
          options.webhookSecret,
          nowSeconds(),
        ),
      },
      method: 'POST',
      signal: AbortSignal.timeout(15_000),
    });
    state.deliveries.push({
      eventId: event.id,
      status: response.status,
      type: String(event.type),
    });
  } catch (error) {
    state.deliveries.push({
      error: error instanceof Error ? error.message : String(error),
      eventId: event.id,
      status: null,
      type: String(event.type),
    });
  }
}
