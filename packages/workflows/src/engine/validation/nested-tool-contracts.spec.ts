import {
  ALL_ACTIONS,
  ALL_TOOLS,
  getActionDefinition,
  toAgentTools,
  toMcpTool,
  toMcpTools,
} from '@genfeedai/actions';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import {
  type ActionContractJsonSchema,
  compileActionContract,
} from './action-contract';

const provenance = {
  nodeId: 'execute-tool',
  runId: 'run-contract-audit',
  workflowId: 'tool-contract-audit',
  workflowVersionId: 'v1',
};
const metric = {
  id: 'total',
  type: 'metric_card',
  sourceKey: 'totalPosts',
  value: 12,
  trend: { direction: 'up', percentage: 5 },
};
function createAdvertisedSchemaAjv(): Ajv {
  const ajv = new Ajv({
    allErrors: true,
    allowUnionTypes: true,
    coerceTypes: false,
    removeAdditional: false,
    strict: true,
    useDefaults: false,
  });
  addFormats(ajv);
  return ajv;
}

const externalPublicationInput = {
  brandId: 'brand-1',
  platform: 'twitter',
  publicationKind: 'post',
  description: 'Already published',
  publicationDate: '2026-10-02T12:00:00.000Z',
  url: 'https://x.com/example/status/123',
};
const fixtures = [
  { id: 'record_external_publication', input: externalPublicationInput },
  {
    id: 'execute_workflow',
    input: {
      workflowId: 'workflow-1',
      variables: {
        topic: 'AI',
        enabled: true,
        sources: [{ tags: ['a'], options: { depth: 2, fallback: null } }],
      },
    },
  },
  {
    id: 'create_workflow',
    input: {
      label: 'Test',
      nodes: [
        {
          id: 'n1',
          type: 'genfeedAction',
          position: { x: 0, y: 0 },
          data: {
            label: 'Generate',
            config: {
              actionId: 'generate',
              inputs: { prompt: 'A cat', type: 'image' },
            },
          },
        },
      ],
      edges: [{ id: 'e1', source: 'n1', target: 'n2' }],
      inputVariables: [
        {
          key: 'topic',
          label: 'Topic',
          type: 'text',
          defaultValue: 'AI',
          validation: { min: 1 },
        },
      ],
      metadata: { custom: { tags: ['campaign'] } },
    },
  },
  {
    id: 'capture_memory',
    input: {
      content: 'Winning post',
      performanceSnapshot: {
        impressions: 100,
        platforms: { twitter: { clicks: 8 } },
      },
    },
  },
  {
    id: 'request_asset',
    input: {
      targetAgentId: 'agent-1',
      assetType: 'image',
      prompt: 'A cat',
      specifications: { aspectRatio: '1:1', reference: { palette: ['red'] } },
    },
  },
  {
    id: 'save_brand_voice_profile',
    input: {
      brandId: 'brand-1',
      voiceProfile: {
        tone: 'Warm',
        audience: ['Founders'],
        style: 'Direct',
        strategy: {
          competitors: ['Example Studio'],
          goals: ['Growth'],
          offers: ['Weekly reports'],
          topics: ['AI'],
        },
        prompting: {
          seeds: [
            {
              topic: 'AI',
              angle: 'Practical',
              audience: 'Founders',
              preferredFormats: ['post'],
            },
          ],
          conversationStarters: [
            {
              id: 'start',
              label: 'Create a post',
              prompt: 'Write about AI',
              topic: 'AI',
              intent: 'create',
            },
          ],
        },
      },
    },
  },
  {
    id: 'render_dashboard',
    input: {
      operation: 'replace',
      blocks: [
        metric,
        { id: 'kpis', type: 'kpi_grid', cards: [metric] },
        {
          id: 'chart',
          type: 'chart',
          chartType: 'line',
          data: [{ date: '2026-09-23', views: 12 }],
          series: [{ key: 'views', label: 'Views', color: 'blue' }],
        },
        {
          id: 'table',
          type: 'table',
          columns: [
            { key: 'name', label: 'Name', sortable: true, align: 'left' },
          ],
          rows: [{ name: 'Test', extra: { enabled: true } }],
        },
      ],
    },
  },
  {
    id: 'save_dashboard_layout',
    input: { brandId: 'brand', version: 2, blocks: [metric] },
  },
  {
    id: 'get_dashboard_layout',
    input: { brandId: 'brand', pageKey: 'overview' },
  },
  {
    id: 'save_dashboard_layout',
    input: {
      document: {
        components: [
          {
            component: 'Dashboard.Stack',
            props: { id: 'group', layout: 'row' },
            children: [
              {
                component: 'Dashboard.MetricCard',
                props: { id: 'total', value: 12, sourceKey: 'totalPosts' },
              },
            ],
          },
        ],
      },
    },
  },
  {
    id: 'save_dashboard_layout',
    input: {
      document: {
        version: 'genfeed.dashboard.openui.v1',
        blocks: [
          { id: 'group', type: 'composite', layout: 'row', blocks: [metric] },
        ],
      },
    },
  },
  {
    id: 'transfer_agent_conversation',
    input: {
      content: 'Continue here',
      deliveryMode: 'SEND',
      idempotencyKey: 'handoff-1',
      artifactReferences: [
        {
          kind: 'post',
          recordId: 'post-1',
          organizationId: 'org-1',
          serializer: 'post',
        },
      ],
      selectedContext: { campaign: { topics: ['AI'], enabled: true } },
    },
  },
  {
    id: 'create_scheduled_release',
    input: {
      release: {
        title: 'Launch',
        baseContent: 'Hello',
        timezone: 'UTC',
        targets: [
          {
            credentialId: 'credential-1',
            platform: 'linkedin',
            settings: {
              title: 'Launch',
              tags: ['AI'],
              options: { notify: true },
            },
          },
        ],
      },
    },
  },
  {
    id: 'update_scheduled_release',
    input: {
      releaseId: 'release-1',
      scope: 'target',
      changes: { settings: { title: 'Updated', tags: ['AI'] } },
    },
  },
  {
    id: 'validate_scheduler_target',
    input: { platform: 'youtube', settings: { title: 'Launch', tags: ['AI'] } },
  },
];

function validateInput(id: string, input: unknown): void {
  const action = getActionDefinition(id);
  if (!action) throw new Error(`Missing action ${id}`);
  compileActionContract(id, {
    inputSchema: action.inputSchema as ActionContractJsonSchema,
    outputSchema: action.outputSchema as ActionContractJsonSchema,
  }).validateInput(input, provenance);
}

describe('nested tool input contracts', () => {
  it.each([
    { date: '2026-10-02T12:00:00.000Z', valid: true },
    { date: '2026-10-02T14:00:00+02:00', valid: true },
    { date: 'not-a-date', valid: false },
    { date: '2026-10-02', valid: false },
    { date: '2026-10-02T12:00:00', valid: false },
    { date: '2026-02-30T12:00:00Z', valid: false },
    { date: 42, valid: false },
  ])(
    'matches advertised and production publication date validation for $date',
    ({ date, valid }) => {
      const tool = toAgentTools(ALL_TOOLS).find(
        (entry) => entry.name === 'record_external_publication',
      );
      if (!tool)
        throw new Error('Missing advertised record_external_publication');
      const validate = createAdvertisedSchemaAjv().compile(tool.parameters);
      const payload = { ...externalPublicationInput, publicationDate: date };
      const original = structuredClone(payload);
      expect(validate(payload), JSON.stringify(validate.errors)).toBe(valid);
      if (valid) {
        expect(() =>
          validateInput('record_external_publication', payload),
        ).not.toThrow();
      } else {
        expect(() =>
          validateInput('record_external_publication', payload),
        ).toThrow();
        expect(validate.errors).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              instancePath: '/publicationDate',
              keyword: typeof date === 'number' ? 'type' : 'format',
            }),
          ]),
        );
      }
      expect(payload).toEqual(original);
    },
  );

  it.each(fixtures)(
    'accepts supported nested input for $id',
    ({ id, input }) => {
      expect(() => validateInput(id, input)).not.toThrow();
    },
  );

  it.each(fixtures)(
    'publishes a usable Agent/MCP schema for $id',
    ({ id, input }) => {
      const legacyScheduler = id === 'validate_scheduler_target';
      const publishedName = legacyScheduler ? 'check_channel' : id;
      const tools = ALL_TOOLS.filter((tool) => tool.name === publishedName);
      // An MCP original that is an unlisted action of a merged tool still
      // publishes its own input contract through that action.
      const mcpSchemas = legacyScheduler
        ? toMcpTools(tools).map((tool) => tool.inputSchema)
        : tools
            .filter((tool) => tool.surfaces.mcp)
            .map((tool) => toMcpTool(tool).inputSchema);
      const schemas = [
        ...toAgentTools(tools).map((tool) => tool.parameters),
        ...mcpSchemas,
      ];
      if (legacyScheduler) {
        expect(getActionDefinition(id)).toBeDefined();
        expect(
          toMcpTools(ALL_TOOLS.filter((tool) => tool.name === id)),
        ).toEqual([]);
      }
      expect(schemas.length).toBeGreaterThan(0);
      const publishedInput = legacyScheduler
        ? { action: 'validate', input }
        : input;
      for (const schema of schemas) {
        const validate = createAdvertisedSchemaAjv().compile(schema);
        expect(validate(publishedInput), JSON.stringify(validate.errors)).toBe(
          true,
        );
      }
    },
  );

  it('accepts a YouTube release target but does not offer it to outside agents', () => {
    const tools = ALL_TOOLS.filter(
      (tool) => tool.name === 'create_scheduled_release',
    );
    const input = {
      release: {
        title: 'Launch',
        baseContent: 'Hello',
        timezone: 'UTC',
        targets: [{ credentialId: 'credential-1', platform: 'youtube' }],
      },
    };

    expect(() =>
      validateInput('create_scheduled_release', input),
    ).not.toThrow();
    expect(
      tools.map((tool) =>
        createAdvertisedSchemaAjv().compile(toMcpTool(tool).inputSchema)(input),
      ),
    ).toEqual([false]);
  });

  it.each([
    [
      'execute_workflow',
      { workflowId: 'wf', variables: { invalid: undefined } },
    ],
    ['execute_workflow', { workflowId: 'wf', variables: [] }],
    [
      'capture_memory',
      { content: 'Post', performanceSnapshot: { invalid: undefined } },
    ],
    [
      'request_asset',
      {
        targetAgentId: 'agent',
        assetType: 'image',
        prompt: 'Cat',
        specifications: 'wrong',
      },
    ],
    [
      'save_dashboard_layout',
      { document: { components: [{ component: 'Dashboard.Unknown' }] } },
    ],
    [
      'render_dashboard',
      {
        operation: 'replace',
        blocks: [{ id: 'chart', type: 'chart', chartType: 'funnel' }],
      },
    ],
    [
      'render_dashboard',
      {
        operation: 'replace',
        blocks: [{ id: 'heading', type: 'section_header', level: 4 }],
      },
    ],
    [
      'create_post',
      {
        targets: [
          {
            credentialId: 'credential',
            platform: 'twitter',
            unknownSetting: true,
          },
        ],
      },
    ],
    [
      'create_post',
      {
        targets: [
          {
            credentialId: 'credential',
            platform: 'twitter',
            settings: 'wrong',
          },
        ],
      },
    ],
    [
      'create_post',
      {
        targets: [
          {
            credentialId: 'credential',
            platform: 'twitter',
            attachments: [{ body: 3 }],
          },
        ],
      },
    ],
    ['save_brand_voice_profile', { voiceProfile: { tone: 7 } }],
    ['save_brand_voice_profile', { voiceProfile: { typo: true } }],
    [
      'render_dashboard',
      {
        operation: 'replace',
        blocks: [
          { ...metric, trend: { direction: 'sideways', percentage: 5 } },
        ],
      },
    ],
    [
      'render_dashboard',
      {
        operation: 'replace',
        blocks: [
          { id: 'table', type: 'table', columns: [{ key: 'name', label: 3 }] },
        ],
      },
    ],
    [
      'transfer_agent_conversation',
      {
        content: 'Hi',
        deliveryMode: 'SEND',
        idempotencyKey: 'key',
        artifactReferences: [
          {
            kind: 'post',
            recordId: 'post',
            organizationId: 'org',
            serializer: 'asset',
          },
        ],
      },
    ],
    [
      'create_workflow',
      { label: 'Test', nodes: [{ id: 'n1', position: { x: 'wrong', y: 0 } }] },
    ],
    [
      'validate_scheduler_target',
      { platform: 'youtube', settings: { invalid: undefined } },
    ],
  ])('rejects malformed nested input for %s', (id, input) => {
    expect(() => validateInput(id as string, input)).toThrow();
  });
});

function findImplicitEmptyObjects(value: unknown, path: string): string[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  const schema = value as Record<string, unknown>;
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  const failures =
    types.includes('object') &&
    schema.properties === undefined &&
    schema.patternProperties === undefined &&
    typeof schema.additionalProperties !== 'object' &&
    schema.maxProperties !== 0
      ? [path]
      : [];
  for (const keyword of [
    'properties',
    'patternProperties',
    '$defs',
    'definitions',
  ]) {
    for (const [key, child] of Object.entries(
      (schema[keyword] ?? {}) as Record<string, unknown>,
    ))
      failures.push(
        ...findImplicitEmptyObjects(child, `${path}.${keyword}.${key}`),
      );
  }
  for (const keyword of [
    'items',
    'additionalProperties',
    'if',
    'then',
    'else',
    'not',
    'contains',
  ])
    failures.push(
      ...findImplicitEmptyObjects(schema[keyword], `${path}.${keyword}`),
    );
  for (const keyword of ['anyOf', 'oneOf', 'allOf', 'prefixItems']) {
    if (Array.isArray(schema[keyword]))
      schema[keyword].forEach((child, index) => {
        failures.push(
          ...findImplicitEmptyObjects(child, `${path}.${keyword}[${index}]`),
        );
      });
  }
  return failures;
}

it('declares fields, a typed map, or intentional emptiness for every published object schema', () => {
  const failures = ALL_ACTIONS.flatMap((action) =>
    ['inputSchema', 'outputSchema'].flatMap((boundary) =>
      findImplicitEmptyObjects(
        action[boundary as 'inputSchema' | 'outputSchema'],
        `${action.id}.${boundary}`,
      ),
    ),
  );
  expect(failures).toEqual([]);
});

// Compiles the full advertised tool catalog. One Ajv instance keeps the
// meta-schema compiled once, and the MCP surface re-spreads the same agent
// parameters, so identical schemas are compiled only once. The explicit timeout
// matches action-catalog-contract.spec.ts for contended CI runners.
it('compiles every advertised Agent and MCP schema with its shared definitions', {
  timeout: 60_000,
}, () => {
  const schemas = [
    ...toAgentTools(ALL_TOOLS).map((tool) => ({
      name: `agent:${tool.name}`,
      schema: tool.parameters,
    })),
    ...toMcpTools(ALL_TOOLS).map((tool) => ({
      name: `mcp:${tool.name}`,
      schema: tool.inputSchema,
    })),
  ];
  const ajv = createAdvertisedSchemaAjv();
  const compiled = new Map<string, string | null>();
  const failures: string[] = [];
  for (const { name, schema } of schemas) {
    const key = JSON.stringify(schema);
    if (!compiled.has(key)) {
      try {
        ajv.compile(schema);
        compiled.set(key, null);
      } catch (error) {
        compiled.set(
          key,
          error instanceof Error ? error.message : String(error),
        );
      }
    }
    const failure = compiled.get(key);
    if (failure) failures.push(`${name}: ${failure}`);
  }
  expect(failures).toEqual([]);
});
