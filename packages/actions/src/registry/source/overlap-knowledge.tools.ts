import { SPEECH_TO_TEXT_PRICE_LABEL } from '@genfeedai/contracts/constants';
import type { SourceTool } from '../../interfaces/source-tool.interface';

const PURPOSE_ENUM = ['BRAND_TRUTH', 'INSPIRATION', 'RESEARCH'] as const;
const KIND_ENUM = [
  'TEXT',
  'URL',
  'FILE',
  'DOCUMENT',
  'VIDEO',
  'AUDIO',
  'RSS',
] as const;
const PROCESSING_STATE_ENUM = [
  'QUEUED',
  'PROCESSING',
  'READY',
  'FAILED',
] as const;

const BRAND_ID_PROPERTY = {
  description:
    'Brand whose Knowledge this acts in. Required when the session has no brand. Use an id from get_brands.',
  type: 'string',
} as const;

/**
 * Brand Knowledge actions shared by the in-app Agent and the MCP server.
 * Every executor resolves the tenant and brand from the authenticated
 * request; ids in parameters never widen scope. Surface intent lives in
 * `curated-actions.catalog.ts`.
 */
export const OVERLAP_KNOWLEDGE_TOOLS: SourceTool[] = [
  {
    creditCost: 0,
    description:
      'Search the brand Knowledge library (saved pages, documents and notes) and return cited passages with their source, purpose, capture time and relevance. Exact names, product codes and quoted phrases in the query are matched verbatim as well as by meaning. Filter by source kind and capture date; when more results exist the answer carries nextCursor, which you pass back with the same query and filters for the next page. Use it before writing anything that must be accurate about the brand.',
    name: 'search_knowledge',
    parameters: {
      properties: {
        brandId: BRAND_ID_PROPERTY,
        cursor: {
          description:
            'nextCursor from the previous page of this same search; omit for the first page',
          maxLength: 512,
          type: 'string',
        },
        kinds: {
          description: 'Restrict to sources of these kinds; omit for all kinds',
          items: { enum: [...KIND_ENUM], type: 'string' },
          type: 'array',
        },
        limit: {
          description: 'Maximum passages to return (1-12)',
          maximum: 12,
          minimum: 1,
          type: 'integer',
        },
        mode: {
          description:
            'search (default) ranks by relevance; timeline lists the matching passages oldest first by capture time, each with its citation, for answering what happened in order',
          enum: ['search', 'timeline'],
          type: 'string',
        },
        occurredFrom: {
          description:
            'Only passages from source versions captured on or after this ISO 8601 date',
          type: 'string',
        },
        occurredTo: {
          description:
            'Only passages from source versions captured on or before this ISO 8601 date',
          type: 'string',
        },
        purposes: {
          description:
            'Restrict to sources with these purposes; omit for all purposes',
          items: { enum: [...PURPOSE_ENUM], type: 'string' },
          type: 'array',
        },
        query: {
          description: 'What you need to know, phrased as a question or topic',
          type: 'string',
        },
        sourceIds: {
          description: 'Restrict to these Knowledge source ids',
          items: { type: 'string' },
          maxItems: 50,
          type: 'array',
        },
      },
      required: ['query'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'Report whether the context behind an answer is complete: per source family (Knowledge by purpose, social connections) whether it is available, partial, stale, disconnected, failed or empty, with the last success time and recovery steps. Call it when a search returns nothing or before claiming something does not exist.',
    name: 'get_context_coverage',
    parameters: {
      properties: {
        brandId: BRAND_ID_PROPERTY,
        purposes: {
          description:
            'Restrict the Knowledge rows to these purposes; omit for all purposes',
          items: { enum: [...PURPOSE_ENUM], type: 'string' },
          type: 'array',
        },
        usage: {
          description:
            'search covers an explicit Knowledge search (default); context covers the automatic answer context',
          enum: ['context', 'search'],
          type: 'string',
        },
      },
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'List the brand Knowledge sources with their purpose, processing state and failure reason.',
    name: 'get_knowledge_sources',
    parameters: {
      properties: {
        brandId: BRAND_ID_PROPERTY,
        limit: {
          description: 'Page size (1-100)',
          maximum: 100,
          minimum: 1,
          type: 'integer',
        },
        page: {
          description: 'Page number starting at 1',
          minimum: 1,
          type: 'integer',
        },
        processingState: {
          description: 'Only sources whose current version is in this state',
          enum: [...PROCESSING_STATE_ENUM],
          type: 'string',
        },
        purpose: {
          description: 'Only sources with this purpose',
          enum: [...PURPOSE_ENUM],
          type: 'string',
        },
      },
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'Read one Knowledge source: metadata, current version state, provenance, a bounded text preview and the spaces it belongs to.',
    name: 'read_knowledge_source',
    parameters: {
      properties: {
        brandId: BRAND_ID_PROPERTY,
        sourceId: { description: 'Knowledge source id', type: 'string' },
      },
      required: ['sourceId'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'Save a page, document, feed, media or pasted text into the brand Knowledge library and start ingestion. Pass sourceId to refresh an existing URL or RSS source. Default purpose is INSPIRATION; pass BRAND_TRUTH only for material the brand owns and vouches for.',
    mcpDescription:
      'Save page, document, feed, media or text to brand Knowledge and ingest it. sourceId refreshes an existing URL/RSS source. Default INSPIRATION; BRAND_TRUTH requires brand-owned, vouched-for material.',
    name: 'capture_knowledge',
    parameters: {
      properties: {
        brandId: BRAND_ID_PROPERTY,
        isTranscriptGenerationAllowed: {
          description: `When true, AUDIO/VIDEO capture may generate a transcript: ${SPEECH_TO_TEXT_PRICE_LABEL}`,
          type: 'boolean',
        },
        kind: {
          description:
            'TEXT for pasted text, URL for a web page, DOCUMENT for a PDF or file URL, RSS for a feed, AUDIO or VIDEO for media',
          enum: ['AUDIO', 'DOCUMENT', 'RSS', 'TEXT', 'URL', 'VIDEO'],
          type: 'string',
        },
        purpose: {
          description: 'How retrieval should treat the source',
          enum: [...PURPOSE_ENUM],
          type: 'string',
        },
        referenceUrl: {
          description:
            'HTTP(S) location for URL, DOCUMENT, RSS, AUDIO and VIDEO sources',
          type: 'string',
        },
        sourceId: {
          description:
            'Existing Knowledge source to refresh. Forbids conflicting title/kind/referenceUrl/text/purpose.',
          type: 'string',
        },
        text: { description: 'Captured text for TEXT sources', type: 'string' },
        title: {
          description: 'Short human title for the source',
          type: 'string',
        },
        transcriptUrl: {
          description: 'Public WebVTT or SRT transcript URL for AUDIO/VIDEO',
          type: 'string',
        },
      },
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'Change the purpose of a Knowledge source (Brand Truth, Inspiration, Research) and optionally hide it from retrieval.',
    name: 'assign_knowledge_purpose',
    parameters: {
      properties: {
        brandId: BRAND_ID_PROPERTY,
        isVisible: {
          description: 'False hides the source from every retrieval',
          type: 'boolean',
        },
        purpose: { enum: [...PURPOSE_ENUM], type: 'string' },
        sourceId: { description: 'Knowledge source id', type: 'string' },
      },
      required: ['sourceId'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'Archive a Knowledge source so it never appears in retrieval again. Its receipts on past outputs are kept.',
    name: 'archive_knowledge_source',
    parameters: {
      properties: {
        brandId: BRAND_ID_PROPERTY,
        sourceId: { description: 'Knowledge source id', type: 'string' },
      },
      required: ['sourceId'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'Requeue ingestion for a Knowledge source whose last attempt failed. Never creates a duplicate.',
    name: 'retry_knowledge_ingestion',
    parameters: {
      properties: {
        brandId: BRAND_ID_PROPERTY,
        sourceId: { description: 'Knowledge source id', type: 'string' },
      },
      required: ['sourceId'],
      type: 'object',
    },
    requiredRole: 'user',
  },
];
