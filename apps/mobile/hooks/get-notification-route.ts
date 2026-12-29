import { WEB_LINKS } from '@/constants/web-links';

export type NotificationRoute = { path: '/schedule' } | { url: string } | null;

/** Where a notification opens. The phone has no draft queue or trends page. */
export function getNotificationRoute(topic: unknown): NotificationRoute {
  switch (topic) {
    case 'publishing.drafts_ready':
      return { url: WEB_LINKS.approvals };
    case 'publishing.published':
    case 'publishing.status':
      return { path: '/schedule' };
    case 'trends.summary':
      return { url: WEB_LINKS.trends };
    default:
      return null;
  }
}
