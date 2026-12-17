import { buildSerializer } from '@serializers/builders';
import { avatarSpeechSerializerConfig } from '@serializers/configs/ingredients/avatar-speech.config';

const avatarSpeechSerializers = buildSerializer(
  'server',
  avatarSpeechSerializerConfig,
);

export const { AvatarSpeechSerializer } = avatarSpeechSerializers;
