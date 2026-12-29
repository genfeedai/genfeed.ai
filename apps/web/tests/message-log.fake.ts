import type { NotificationsService } from '@genfeedai/services/core/notifications.service';

/** The messages the person was shown, in order. */
export function createMessageLog() {
  const messages: Array<[kind: string, text: string]> = [];
  const show = (kind: string) => (text: string) => {
    messages.push([kind, text]);
  };
  return {
    messages,
    notificationsService: {
      error: show('error'),
      info: show('info'),
      success: show('success'),
      warning: show('warning'),
    } as unknown as NotificationsService,
  };
}
