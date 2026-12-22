import {
  arraySchema,
  closedObjectSchema,
  INTEGER_SCHEMA,
  JSON_DOCUMENT_SCHEMA,
  NON_EMPTY_STRING_SCHEMA,
  STRING_SCHEMA,
} from './schema-builders';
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
    outputSchema: closedObjectSchema({ posterUrl: NON_EMPTY_STRING_SCHEMA }, [
      'posterUrl',
    ]),
  },
  'story.compose-film': {
    inputSchema: closedObjectSchema(
      {
        scenes: arraySchema(JSON_DOCUMENT_SCHEMA),
        format: STRING_SCHEMA,
        portrait: JSON_DOCUMENT_SCHEMA,
        landscape: JSON_DOCUMENT_SCHEMA,
        stillMotion: STRING_SCHEMA,
        endSlate: STRING_SCHEMA,
        motionScenes: arraySchema(JSON_DOCUMENT_SCHEMA),
        clips: arraySchema(JSON_DOCUMENT_SCHEMA),
        wideScenes: arraySchema(JSON_DOCUMENT_SCHEMA),
        narration: arraySchema(JSON_DOCUMENT_SCHEMA),
        musicUrl: STRING_SCHEMA,
        title: STRING_SCHEMA,
        names: STRING_SCHEMA,
        locale: STRING_SCHEMA,
        songUrl: STRING_SCHEMA,
      },
      ['scenes', 'narration', 'title'],
    ),
    outputSchema: closedObjectSchema(
      {
        videoUrl: NON_EMPTY_STRING_SCHEMA,
        tvVideoUrl: NON_EMPTY_STRING_SCHEMA,
      },
      ['videoUrl', 'tvVideoUrl'],
    ),
  },
  'story.picture-book': {
    inputSchema: closedObjectSchema(
      {
        pageCount: INTEGER_SCHEMA,
        scenes: arraySchema(JSON_DOCUMENT_SCHEMA),
        locale: STRING_SCHEMA,
        title: STRING_SCHEMA,
      },
      ['scenes', 'title'],
    ),
    outputSchema: closedObjectSchema({ pdfUrl: NON_EMPTY_STRING_SCHEMA }, [
      'pdfUrl',
    ]),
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
    outputSchema: closedObjectSchema({ audioUrl: NON_EMPTY_STRING_SCHEMA }, [
      'audioUrl',
    ]),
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
    outputSchema: closedObjectSchema({ songUrl: NON_EMPTY_STRING_SCHEMA }, [
      'songUrl',
    ]),
  },
};
