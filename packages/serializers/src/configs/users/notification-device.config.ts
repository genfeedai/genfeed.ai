import { notificationDeviceAttributes } from '@serializers/attributes/users/notification-device.attributes';
import { simpleConfig } from '@serializers/builders';

export const notificationDeviceSerializerConfig = simpleConfig(
  'notification-device',
  notificationDeviceAttributes,
);
