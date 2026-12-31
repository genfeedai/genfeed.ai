import type { ActionJsonSchema } from '../../interfaces/action-definition.interface';
import {
  enumSchema,
  INTEGER_SCHEMA,
  NUMBER_SCHEMA,
  STRING_SCHEMA,
} from './schema-builders';

/** The style settings of the caption step, as the workflow editor saves them. */
export const CAPTION_FIELD_SCHEMAS = {
  activeWordColor: STRING_SCHEMA,
  backgroundOpacity: NUMBER_SCHEMA,
  bottomAnchorRatio: NUMBER_SCHEMA,
  fontFamily: STRING_SCHEMA,
  // The editor offers named sizes; a number is a height in pixels.
  fontSize: {
    anyOf: [enumSchema(['small', 'medium', 'large'] as const), NUMBER_SCHEMA],
  },
  maxWordsPerGroup: INTEGER_SCHEMA,
  textCase: STRING_SCHEMA,
} satisfies Record<string, ActionJsonSchema>;

export type CaptionField = keyof typeof CAPTION_FIELD_SCHEMAS;

export function isCaptionField(field: string): field is CaptionField {
  return Object.hasOwn(CAPTION_FIELD_SCHEMAS, field);
}
