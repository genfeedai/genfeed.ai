import {
  arraySchema,
  BOOLEAN_SCHEMA,
  closedObjectSchema,
  STRING_SCHEMA,
} from './schema-builders';

/**
 * The authenticated identity the work runs as. The server captures it when it
 * queues the run and carries it with the work, so every contract it crosses must
 * name it: a closed schema rejects the run otherwise.
 */
export const INITIATING_ACTOR = closedObjectSchema(
  {
    apiKeyId: STRING_SCHEMA,
    isApiKey: BOOLEAN_SCHEMA,
    organizationId: STRING_SCHEMA,
    scopes: arraySchema(STRING_SCHEMA),
    userId: STRING_SCHEMA,
  },
  ['isApiKey', 'organizationId', 'scopes', 'userId'],
);
