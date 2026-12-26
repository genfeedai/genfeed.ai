import { publicToolUploadAttributes } from '@serializers/attributes/content/public-tool-upload.attributes';
import { simpleConfig } from '@serializers/builders';

export const publicToolUploadSerializerConfig = simpleConfig(
  'public-tool-upload',
  publicToolUploadAttributes,
);
