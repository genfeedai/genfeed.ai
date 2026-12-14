import type { ActionContractSchemas } from './action-contract.interface';
import {
  arraySchema,
  closedObjectSchema,
  NUMBER_SCHEMA,
  STRING_SCHEMA,
} from './schema-builders';

const COLLECTION_ITEM = closedObjectSchema(
  {
    brandId: STRING_SCHEMA,
    organizationId: STRING_SCHEMA,
    topicId: STRING_SCHEMA,
    topicSourceIds: arraySchema(STRING_SCHEMA),
    userId: STRING_SCHEMA,
  },
  ['brandId', 'organizationId', 'topicId', 'topicSourceIds', 'userId'],
);

const COLLECTION_RESULT = closedObjectSchema(
  {
    failedSourceCount: NUMBER_SCHEMA,
    sourceCount: NUMBER_SCHEMA,
    topicId: STRING_SCHEMA,
  },
  ['failedSourceCount', 'sourceCount', 'topicId'],
);

const CONTRACTS: Readonly<Record<string, ActionContractSchemas>> = {
  'listening-topic.collection.discover': {
    inputSchema: closedObjectSchema({}, []),
    outputSchema: closedObjectSchema({ items: arraySchema(COLLECTION_ITEM) }, [
      'items',
    ]),
  },
  'listening-topic.collection.run': {
    inputSchema: closedObjectSchema({ request: COLLECTION_ITEM }, ['request']),
    outputSchema: COLLECTION_RESULT,
  },
};

export function getListeningTopicActionContract(
  id: string,
): ActionContractSchemas | undefined {
  return CONTRACTS[id];
}
