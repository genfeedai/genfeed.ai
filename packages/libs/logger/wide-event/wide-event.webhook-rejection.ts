import type { Request } from 'express';
import type { WideEventSink } from './wide-event.lifecycle';

/** A request sink also takes the errors that only show across many requests. */
export interface WideEventHttpSink extends WideEventSink {
  error(message: string): void;
}

export const WEBHOOK_REJECTION_WINDOW_MS = 24 * 60 * 60 * 1000;
export const WEBHOOK_REJECTION_THRESHOLD = 3;

/**
 * Headers that providers sign their deliveries with. Discord's
 * `x-signature-ed25519` is left out on purpose: Discord sends bad signatures
 * as a routine check that the endpoint refuses them.
 */
const SIGNATURE_HEADERS = [
  'signature',
  'stripe-signature',
  'webhook-signature',
  'x-hub-signature-256',
  'x-slack-signature',
  'x-twilio-signature',
  'x-twitter-webhooks-signature',
  'x-vercel-signature',
  'x-webhook-token',
] as const;

/** A probe sends neither a signature nor the token we put in callback URLs. */
function hasDeliveryProof(request: Request): boolean {
  return (
    SIGNATURE_HEADERS.some((name) => Boolean(request.headers[name])) ||
    Boolean(request.query?.token)
  );
}

/**
 * Reports a webhook route that keeps refusing deliveries a provider signed: a
 * wrong secret or an altered body loses every event with nothing but warnings
 * to show for it. One error per route and window, so it stays one Sentry issue
 * however many deliveries fail.
 */
export function createWebhookRejectionMonitor(
  sink: Pick<WideEventHttpSink, 'error'>,
  now: () => number = Date.now,
): (
  request: Request,
  securityEvent: string,
  route: string | undefined,
) => void {
  const windows = new Map<string, { count: number; startedAt: number }>();

  return (request, securityEvent, route) => {
    if (
      securityEvent !== 'webhook_signature_invalid' ||
      !route ||
      !hasDeliveryProof(request)
    )
      return;

    const time = now();
    const current = windows.get(route);
    const window =
      current && time - current.startedAt < WEBHOOK_REJECTION_WINDOW_MS
        ? current
        : { count: 0, startedAt: time };
    window.count += 1;
    windows.set(route, window);

    if (window.count === WEBHOOK_REJECTION_THRESHOLD) {
      sink.error(`Signed webhook deliveries keep being rejected: ${route}`);
    }
  };
}
