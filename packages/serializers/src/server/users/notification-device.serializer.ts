import { buildSerializer } from '@serializers/builders';
import { notificationDeviceSerializerConfig } from '@serializers/configs';

export const { NotificationDeviceSerializer } = buildSerializer(
  'server',
  notificationDeviceSerializerConfig,
);
