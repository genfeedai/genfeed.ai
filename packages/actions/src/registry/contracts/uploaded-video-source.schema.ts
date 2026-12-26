import { closedObjectSchema, NON_EMPTY_STRING_SCHEMA } from './schema-builders';

/** A video a website visitor uploaded for one free tool run. */
export const UPLOADED_VIDEO_SOURCE_SCHEMA = closedObjectSchema(
  {
    contentType: NON_EMPTY_STRING_SCHEMA,
    mediaUrl: NON_EMPTY_STRING_SCHEMA,
    storageKey: NON_EMPTY_STRING_SCHEMA,
    title: NON_EMPTY_STRING_SCHEMA,
    uploadArtifactId: NON_EMPTY_STRING_SCHEMA,
  },
  ['contentType', 'mediaUrl', 'storageKey', 'title', 'uploadArtifactId'],
);
