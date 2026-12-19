import type { ActionJsonSchema } from '../../interfaces/action-definition.interface';
import {
  arraySchema,
  BOOLEAN_SCHEMA,
  closedObjectSchema,
  INTEGER_SCHEMA,
  JSON_DOCUMENT_SCHEMA,
  NUMBER_SCHEMA,
  nullableSchema,
  STRING_SCHEMA,
} from './schema-builders';

const ITERATION_PROPERTIES = {
  iteration: INTEGER_SCHEMA,
  rewritten: BOOLEAN_SCHEMA,
  score: NUMBER_SCHEMA,
};

const OUTPUT_PROPERTIES = {
  breakdown: nullableSchema(JSON_DOCUMENT_SCHEMA),
  converged: BOOLEAN_SCHEMA,
  history: arraySchema(
    closedObjectSchema(ITERATION_PROPERTIES, Object.keys(ITERATION_PROPERTIES)),
  ),
  iterations: INTEGER_SCHEMA,
  rating: nullableSchema(STRING_SCHEMA),
  score: NUMBER_SCHEMA,
  suggestions: arraySchema(STRING_SCHEMA),
  targetKeyword: nullableSchema(STRING_SCHEMA),
  text: STRING_SCHEMA,
  title: nullableSchema(STRING_SCHEMA),
};

export const ITERATIVE_SEO_REFINE_OUTPUT_SCHEMA: ActionJsonSchema =
  closedObjectSchema(OUTPUT_PROPERTIES, Object.keys(OUTPUT_PROPERTIES));
