import {
  type INotificationInboxCount,
  type INotificationInboxItem,
  type INotificationPreference,
  type JsonApiCollectionResponse,
  type JsonApiSingleResponse,
  type NotificationTopic,
  PUSH_NOTIFICATION_PREFERENCES,
} from '@genfeedai/contracts/interfaces';
import { apiRequest } from '@/services/api/base-http.service';

const INBOX_ENDPOINT = 'users/me/notification-inbox';

export interface PushCategory {
  description: string;
  isEnabled: boolean;
  label: string;
  topic: NotificationTopic;
}

function readUnreadCount(
  response: JsonApiSingleResponse<Omit<INotificationInboxCount, 'id'>>,
): number {
  const count = response.data?.attributes?.unreadCount;
  if (typeof count !== 'number') {
    throw new Error('The unread count could not be read.');
  }
  return count;
}

function pushPreferenceEndpoint(topic: NotificationTopic): string {
  return `users/me/notification-preferences/topics/${topic}/push`;
}

class NotificationInboxService {
  async findLatest(token: string): Promise<{ data: INotificationInboxItem[] }> {
    const response = await apiRequest<
      JsonApiCollectionResponse<Omit<INotificationInboxItem, 'id'>>
    >(token, INBOX_ENDPOINT);
    return {
      data: response.data.flatMap((resource) =>
        resource.attributes
          ? [{ ...resource.attributes, id: resource.id }]
          : [],
      ),
    };
  }

  async countUnread(token: string): Promise<number> {
    return readUnreadCount(
      await apiRequest(token, `${INBOX_ENDPOINT}/unread-count`),
    );
  }

  /** Marks one notification read and returns how many are left. */
  async markRead(token: string, id: string): Promise<number> {
    return readUnreadCount(
      await apiRequest(token, `${INBOX_ENDPOINT}/read`, {
        body: [id],
        method: 'PATCH',
      }),
    );
  }

  async markAllRead(token: string): Promise<number> {
    return readUnreadCount(
      await apiRequest(token, `${INBOX_ENDPOINT}/read-all`, {
        method: 'PATCH',
      }),
    );
  }

  async findPushCategories(token: string): Promise<{ data: PushCategory[] }> {
    const data = await Promise.all(
      PUSH_NOTIFICATION_PREFERENCES.map(
        async ({ description, isDefaultEnabled, label, topic }) => {
          const response = await apiRequest<
            JsonApiSingleResponse<Partial<INotificationPreference>>
          >(token, pushPreferenceEndpoint(topic));
          return {
            description,
            isEnabled: response.data?.attributes?.isEnabled ?? isDefaultEnabled,
            label,
            topic,
          };
        },
      ),
    );
    return { data };
  }

  async setPushCategory(
    token: string,
    topic: NotificationTopic,
    isEnabled: boolean,
  ): Promise<void> {
    await apiRequest(token, pushPreferenceEndpoint(topic), {
      body: { isEnabled },
      method: 'PATCH',
    });
  }
}

export const notificationInboxService = new NotificationInboxService();
