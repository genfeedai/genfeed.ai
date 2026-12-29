import { buildSerializer } from '@serializers/builders';
import { publicToolUploadSerializerConfig } from '@serializers/configs';

export const { PublicToolUploadSerializer } = buildSerializer(
  'server',
  publicToolUploadSerializerConfig,
);
