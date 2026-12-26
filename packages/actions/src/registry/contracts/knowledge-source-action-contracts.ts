import type { ActionContractSchemas } from './action-contract.interface';
import {
  arraySchema,
  BOOLEAN_SCHEMA,
  closedObjectSchema,
  enumSchema,
  JSON_DOCUMENT_SCHEMA,
  NUMBER_SCHEMA,
  STRING_SCHEMA,
} from './schema-builders';

/**
 * The authenticated identity the work runs as. The server captures it when it
 * queues the run and carries it on every request, so the contract must name it:
 * a closed request rejects it before the first node runs.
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
const INGEST_REQUEST = closedObjectSchema(
  {
    initiatingActor: INITIATING_ACTOR,
    organizationId: STRING_SCHEMA,
    sourceId: STRING_SCHEMA,
    versionId: STRING_SCHEMA,
  },
  ['organizationId', 'sourceId', 'versionId'],
);
const BACKFILL_REQUEST = closedObjectSchema(
  { initiatingActor: INITIATING_ACTOR, organizationId: STRING_SCHEMA },
  ['organizationId'],
);
const SOURCE = closedObjectSchema(
  {
    brandId: STRING_SCHEMA,
    id: STRING_SCHEMA,
    kind: enumSchema([
      'AUDIO',
      'DOCUMENT',
      'FILE',
      'RSS',
      'TEXT',
      'URL',
      'VIDEO',
    ] as const),
    purpose: enumSchema(['BRAND_TRUTH', 'INSPIRATION', 'RESEARCH'] as const),
    scope: enumSchema(['brand', 'org', 'personal'] as const),
    title: STRING_SCHEMA,
    userId: STRING_SCHEMA,
  },
  ['id', 'kind', 'purpose', 'scope', 'title', 'userId'],
);
const VERSION = closedObjectSchema(
  {
    id: STRING_SCHEMA,
    isCurrent: BOOLEAN_SCHEMA,
    isTranscriptGenerationAllowed: BOOLEAN_SCHEMA,
    referenceUrl: STRING_SCHEMA,
    text: STRING_SCHEMA,
    transcriptUrl: STRING_SCHEMA,
    version: NUMBER_SCHEMA,
  },
  ['id', 'isCurrent', 'version'],
);
const STATE_PROPERTIES = {
  chunks: arraySchema(STRING_SCHEMA),
  embeddingManifestId: STRING_SCHEMA,
  extractedCues: arraySchema(
    closedObjectSchema(
      { endMs: NUMBER_SCHEMA, startMs: NUMBER_SCHEMA, text: STRING_SCHEMA },
      ['endMs', 'startMs', 'text'],
    ),
  ),
  initiatingActor: INITIATING_ACTOR,
  extracted: closedObjectSchema(
    {
      endMs: NUMBER_SCHEMA,
      etag: STRING_SCHEMA,
      lastModified: STRING_SCHEMA,
      mediaUrl: STRING_SCHEMA,
      mimeType: STRING_SCHEMA,
      notModified: BOOLEAN_SCHEMA,
      startMs: NUMBER_SCHEMA,
      text: STRING_SCHEMA,
    },
    ['text'],
  ),
  failure: STRING_SCHEMA,
  organizationId: STRING_SCHEMA,
  source: SOURCE,
  sourceId: STRING_SCHEMA,
  status: enumSchema(['failed', 'ready', 'skipped', 'unsupported'] as const),
  version: VERSION,
  versionId: STRING_SCHEMA,
} as const;
const STATE = closedObjectSchema(STATE_PROPERTIES, [
  'organizationId',
  'sourceId',
  'status',
  'versionId',
]);
const RESULT = closedObjectSchema(
  {
    chunkCount: NUMBER_SCHEMA,
    sourceId: STRING_SCHEMA,
    // `queued` is the finalize outcome while the sealed embedding manifest is
    // still being embedded: the ingest run is done, the version is not ready.
    status: enumSchema([
      'completed',
      'failed',
      'queued',
      'skipped',
      'unsupported',
    ] as const),
    versionId: STRING_SCHEMA,
  },
  ['chunkCount', 'sourceId', 'status', 'versionId'],
);
const FAILURE = closedObjectSchema(
  {
    error: STRING_SCHEMA,
    failedNodeId: STRING_SCHEMA,
    nodeOutputs: JSON_DOCUMENT_SCHEMA,
  },
  ['error', 'failedNodeId', 'nodeOutputs'],
);

const CONTRACTS: Readonly<Record<string, ActionContractSchemas>> = {
  'knowledge.source.chunk': {
    inputSchema: closedObjectSchema({ state: STATE }, ['state']),
    outputSchema: STATE,
  },
  'knowledge.source.discover-backfill': {
    inputSchema: closedObjectSchema(
      {
        request: BACKFILL_REQUEST,
      },
      ['request'],
    ),
    outputSchema: closedObjectSchema({ items: arraySchema(INGEST_REQUEST) }, [
      'items',
    ]),
  },
  'knowledge.source.extract': {
    inputSchema: closedObjectSchema({ state: STATE }, ['state']),
    outputSchema: STATE,
  },
  'knowledge.source.finalize': {
    inputSchema: {
      oneOf: [
        closedObjectSchema({ state: STATE }, ['state']),
        closedObjectSchema({ failure: FAILURE, state: STATE }, ['failure']),
      ],
    },
    outputSchema: RESULT,
  },
  'knowledge.source.load': {
    inputSchema: closedObjectSchema({ request: INGEST_REQUEST }, ['request']),
    outputSchema: STATE,
  },
  'knowledge.source.mark-processing': {
    inputSchema: closedObjectSchema({ state: STATE }, ['state']),
    outputSchema: STATE,
  },
  'knowledge.source.replace-chunks': {
    inputSchema: closedObjectSchema({ state: STATE }, ['state']),
    outputSchema: STATE,
  },
};

export function getKnowledgeSourceActionContract(
  id: string,
): ActionContractSchemas | undefined {
  return CONTRACTS[id];
}
