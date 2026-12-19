import { WEB_LINKS } from '@/constants/web-links';

export interface NotificationData {
  type?: string;
  topic?: string;
  id?: string;
  contentId?: string;
  approvalId?: string;
}

export type NotificationRoute =
  | { path: `/ingredient/${string}` }
  | { url: string }
  | { path: '/content' }
  | { path: '/review' }
  | { path: '/schedule' }
  | null;

export function getNotificationRoute(
  data: NotificationData,
): NotificationRoute {
  const kind = data.type ?? data.topic;
  switch (kind) {
    case 'content_ready':
      return data.contentId ? { path: `/ingredient/${data.contentId}` } : null;
    case 'analytics_update':
    case 'analytics.daily_brief':
    case 'trends.summary':
      return { url: WEB_LINKS.analytics };
    case 'publishing.drafts_ready':
    case 'discovery.news':
      return { path: '/content' };
    case 'publishing.status':
      return { path: '/schedule' };
    case 'approval_request':
    case 'approval_reminder':
    case 'approval_decision':
      return { path: '/review' };
    default:
      return null;
  }
}
