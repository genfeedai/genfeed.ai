import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import SettingsNotificationsPage from './settings-notifications-page';
import TopicChannelPreferences from './topic-channel-preferences';

export const generateMetadata = createPageMetadata('Notifications');

export default function SettingsNotifications() {
  return (
    <div className="flex flex-col gap-6">
      <TopicChannelPreferences />
      <SettingsNotificationsPage />
    </div>
  );
}
