import {
  arraySchema,
  closedObjectSchema,
  INTEGER_SCHEMA,
  JSON_DOCUMENT_SCHEMA,
  NON_EMPTY_STRING_SCHEMA,
  STRING_SCHEMA,
} from './schema-builders';

/** The link to what a step made, and the Library asset that keeps it. */
const savedAssetSchema = (link: string) =>
  closedObjectSchema(
    {
      id: STRING_SCHEMA,
      status: STRING_SCHEMA,
      [link]: NON_EMPTY_STRING_SCHEMA,
    },
    [link],
  );

export const STORY_ACTION_CONTRACTS = {
  'story.poster-overlay': {
    inputSchema: closedObjectSchema(
      {
        imageUrl: NON_EMPTY_STRING_SCHEMA,
        locale: STRING_SCHEMA,
        title: NON_EMPTY_STRING_SCHEMA,
        printable: INTEGER_SCHEMA,
      },
      ['imageUrl', 'title'],
    ),
    outputSchema: savedAssetSchema('posterUrl'),
  },
  'story.compose-film': {
    inputSchema: closedObjectSchema(
      {
        format: STRING_SCHEMA,
        aspectRatio: STRING_SCHEMA,
        endSlate: STRING_SCHEMA,
        clips: arraySchema(JSON_DOCUMENT_SCHEMA),
        narration: arraySchema(JSON_DOCUMENT_SCHEMA),
        musicUrl: STRING_SCHEMA,
        title: STRING_SCHEMA,
        names: STRING_SCHEMA,
        locale: STRING_SCHEMA,
        songUrl: STRING_SCHEMA,
      },
      ['clips', 'narration', 'title'],
    ),
    outputSchema: savedAssetSchema('videoUrl'),
  },
  'story.picture-book': {
    inputSchema: closedObjectSchema(
      {
        pageCount: INTEGER_SCHEMA,
        aspectRatio: STRING_SCHEMA,
        scenes: arraySchema(JSON_DOCUMENT_SCHEMA),
        locale: STRING_SCHEMA,
        title: STRING_SCHEMA,
      },
      ['scenes', 'title'],
    ),
    outputSchema: savedAssetSchema('pdfUrl'),
  },
  'story.radio-mix': {
    inputSchema: closedObjectSchema(
      {
        format: STRING_SCHEMA,
        durationSeconds: INTEGER_SCHEMA,
        narrationUrl: NON_EMPTY_STRING_SCHEMA,
        musicUrl: STRING_SCHEMA,
        locale: STRING_SCHEMA,
        scriptJson: STRING_SCHEMA,
      },
      ['narrationUrl'],
    ),
    outputSchema: savedAssetSchema('audioUrl'),
  },
  'story.generate-song': {
    inputSchema: closedObjectSchema(
      {
        model: STRING_SCHEMA,
        format: STRING_SCHEMA,
        durationSeconds: INTEGER_SCHEMA,
        lyrics: NON_EMPTY_STRING_SCHEMA,
        locale: STRING_SCHEMA,
      },
      ['lyrics'],
    ),
    outputSchema: savedAssetSchema('songUrl'),
  },
};
