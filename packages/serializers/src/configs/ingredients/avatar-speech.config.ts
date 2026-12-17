import { avatarSpeechAttributes } from '@serializers/attributes/ingredients/avatar-speech.attributes';
import { simpleConfig } from '@serializers/builders';

export const avatarSpeechSerializerConfig = simpleConfig(
  'avatar-speech',
  avatarSpeechAttributes,
);
