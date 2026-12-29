export const SYSTEM_EVENT_TYPES = [
  'user.created',
  'user.deletion_requested',
  'subscription.created',
  'subscription.updated',
  'subscription.canceled',
  'subscription.payment_succeeded',
  'payment.failed',
  'credits.purchased',
] as const;
export type SystemEventType =
  | 'user.created'
  | 'user.deletion_requested'
  | 'subscription.created'
  | 'subscription.updated'
  | 'subscription.canceled'
  | 'subscription.payment_succeeded'
  | 'payment.failed'
  | 'credits.purchased';

export interface SystemEvent {
  version: 1;
  id: string;
  type: SystemEventType;
  occurredAt: string;
  data: {
    objectId: string;
    email?: string;
    customerId?: string;
    amountMinor?: number;
    currency?: string;
    credits?: number;
    status?: string;
    cancelAtPeriodEnd?: boolean;
  };
}

export type SystemNotificationTarget =
  | { provider: 'discord'; webhookUrl: string }
  | { provider: 'telegram'; chatId: string }
  | { provider: 'email'; address: string };

export interface SystemNotificationDeliveryRequest {
  event: SystemEvent;
  target: SystemNotificationTarget;
  idempotencyKey: string;
}
