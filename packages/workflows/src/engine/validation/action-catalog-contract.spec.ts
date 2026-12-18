import { ALL_ACTIONS, getActionDefinition } from '@genfeedai/actions';
import { describe, expect, it } from 'vitest';
import {
  type ActionContractJsonSchema,
  compileActionContract,
} from './action-contract';

/**
 * Every published action is compiled by the engine at API bootstrap, so a single
 * unconstrained schema takes the whole process down rather than failing the one
 * workflow that uses it. Compile the catalog here instead, where the failure is
 * a red unit test naming every offender at once.
 */
describe('published action catalog', () => {
  // Compiles the full published catalog. Adding one action is cheap locally,
  // but a contended CI runner can exceed the 15s package default.
  it('compiles every action contract the engine will register', {
    timeout: 60_000,
  }, () => {
    const failures: string[] = [];
    for (const action of ALL_ACTIONS) {
      try {
        compileActionContract(action.id, {
          inputSchema: action.inputSchema as ActionContractJsonSchema,
          outputSchema: action.outputSchema as ActionContractJsonSchema,
        });
      } catch (error: unknown) {
        failures.push(
          error instanceof Error ? error.message : `${action.id}: unknown`,
        );
      }
    }
    expect(failures).toEqual([]);
  });

  it('accepts a portrait and saved narration without a prompt only for avatars', () => {
    const action = getActionDefinition('generate');
    const contract = compileActionContract('generate', {
      inputSchema: action?.inputSchema as ActionContractJsonSchema,
      outputSchema: action?.outputSchema as ActionContractJsonSchema,
    });
    const provenance = {
      nodeId: 'generate',
      runId: 'run',
      workflowId: 'workflow',
      workflowVersionId: 'version',
    };
    const input = {
      type: 'avatar',
      brandId: 'brand',
      photoIngredientId: 'portrait',
      audioIngredientId: 'speech',
      aspectRatio: '9:16',
      model: 'heygen/heygen-avatar-6',
      motion: { expressiveness: 'less' },
    };
    expect(() => contract.validateInput(input, provenance)).not.toThrow();
    for (const invalid of [
      { type: 'image' },
      { prompt: 'new speech' },
      { voiceId: 'voice' },
      { extra: true },
    ]) {
      expect(() =>
        contract.validateInput({ ...input, ...invalid }, provenance),
      ).toThrow();
    }
  });

  it('accepts an in-flight generate image result without a CDN url', () => {
    const action = getActionDefinition('generate');
    expect(action).toBeDefined();
    const contract = compileActionContract('generate', {
      inputSchema: (action?.inputSchema ?? {}) as ActionContractJsonSchema,
      outputSchema: (action?.outputSchema ?? {}) as ActionContractJsonSchema,
    });
    const provenance = {
      nodeId: 'execute-tool',
      runId: 'run-1',
      workflowId: 'agent.tool.generate',
      workflowVersionId: 'v1',
    };

    expect(() =>
      contract.validateOutput(
        {
          creditsUsed: 0,
          data: { id: 'img-1', status: 'processing' },
          isBillingDelegated: true,
          nextActions: [],
          success: true,
        },
        provenance,
      ),
    ).not.toThrow();

    expect(() =>
      contract.validateOutput(
        {
          creditsUsed: 0,
          data: {
            id: 'img-1',
            status: 'processing',
            url: undefined,
          },
          isBillingDelegated: true,
          success: true,
        },
        provenance,
      ),
    ).toThrow('Action contract output validation failed');
  });
});

describe('tool mutation approval output contract', () => {
  const action = getActionDefinition('generate_turbo_content');
  const contract = compileActionContract('generate_turbo_content', {
    inputSchema: (action?.inputSchema ?? {}) as ActionContractJsonSchema,
    outputSchema: (action?.outputSchema ?? {}) as ActionContractJsonSchema,
  });
  const provenance = {
    nodeId: 'execute-tool',
    runId: 'run-batch',
    workflowId: 'agent.tool.generate_turbo_content',
    workflowVersionId: 'v1',
  };
  const output = {
    approvalId: 'approval-1',
    approvalStatus: 'pending',
    creditsUsed: 0,
    data: {
      approvalId: 'approval-1',
      mutationPolicy: 'approval-required',
      status: 'pending',
      toolName: 'generate_turbo_content',
    },
    mutationPolicy: 'approval-required',
    nextActions: [],
    requiresConfirmation: true,
    success: true,
  };

  it.each(['pending', 'approved', 'declined'])(
    'accepts the declared %s approval envelope',
    (approvalStatus) => {
      expect(() =>
        contract.validateOutput({ ...output, approvalStatus }, provenance),
      ).not.toThrow();
    },
  );

  it.each([
    { approvalStatus: 'unknown' },
    { mutationPolicy: 'unsafe' },
    { unexpected: true },
  ])('rejects invalid approval metadata: %j', (invalid) => {
    expect(() =>
      contract.validateOutput({ ...output, ...invalid }, provenance),
    ).toThrow('Action contract output validation failed');
  });
});

describe('generate_turbo_content input contract', () => {
  const action = getActionDefinition('generate_turbo_content');
  const contract = compileActionContract('generate_turbo_content', {
    inputSchema: (action?.inputSchema ?? {}) as ActionContractJsonSchema,
    outputSchema: (action?.outputSchema ?? {}) as ActionContractJsonSchema,
  });
  const provenance = {
    nodeId: 'execute-tool',
    runId: 'run-batch',
    workflowId: 'agent.tool.generate_turbo_content',
    workflowVersionId: 'v1',
  };
  const input = { count: 5, platforms: ['instagram'] };

  it.each([
    { end: '2026-09-30', start: '2026-09-23' },
    { end: '2026-09-30T12:00:00.000Z', start: '2026-09-23T12:00:00.000Z' },
  ])('accepts a scheduling range: %j', (dateRange) => {
    expect(() =>
      contract.validateInput({ ...input, dateRange }, provenance),
    ).not.toThrow();
  });

  it.each([
    {
      carouselPercent: 10,
      imagePercent: 60,
      reelPercent: 5,
      storyPercent: 0,
      videoPercent: 25,
    },
    { imagePercent: 100 },
    {},
  ])('accepts a supported content mix: %j', (contentMix) => {
    expect(() =>
      contract.validateInput({ ...input, contentMix }, provenance),
    ).not.toThrow();
  });

  it('keeps scheduling and content mix optional for handler defaults', () => {
    expect(() => contract.validateInput(input, provenance)).not.toThrow();
  });

  it.each([
    [{ dateRange: { start: '2026-09-23' } }, '$.dateRange.end'],
    [{ dateRange: { end: '2026-09-30' } }, '$.dateRange.start'],
    [
      { dateRange: { end: '2026-09-30', start: 123 } },
      '$.dateRange.start: must be string',
    ],
    [
      { dateRange: { end: '2026-09-30', start: '2026-09-23', extra: true } },
      '$.dateRange.extra',
    ],
    [
      { contentMix: { imagePercent: '100' } },
      '$.contentMix.imagePercent: must be number',
    ],
    [
      { contentMix: { unsupportedPercent: 100 } },
      '$.contentMix.unsupportedPercent',
    ],
  ])('rejects invalid nested inputs: %j', (invalid, errorPath) => {
    expect(() =>
      contract.validateInput({ ...input, ...invalid }, provenance),
    ).toThrow(errorPath);
  });
});

describe('knowledge.source.extract output contract', () => {
  const action = getActionDefinition('knowledge.source.extract');
  const contract = compileActionContract('knowledge.source.extract', {
    inputSchema: (action?.inputSchema ?? {}) as ActionContractJsonSchema,
    outputSchema: (action?.outputSchema ?? {}) as ActionContractJsonSchema,
  });
  const provenance = {
    nodeId: 'extract-source',
    runId: 'run-knowledge-extract',
    workflowId: 'knowledge.source.ingest',
    workflowVersionId: 'v1',
  };
  const baseState = {
    organizationId: 'org-1',
    sourceId: 'source-1',
    status: 'ready' as const,
    versionId: 'version-1',
  };

  // Regression for a real web URL fetch: the HTTP response carried an ETag
  // and a Last-Modified header, and the output contract rejected both as
  // additional properties, failing every web-source capture in production.
  it('accepts a web fetch result carrying etag and lastModified', () => {
    expect(() =>
      contract.validateOutput(
        {
          ...baseState,
          extracted: {
            etag: 'W/"abc123"',
            lastModified: 'Wed, 24 Sep 2026 09:00:00 GMT',
            mimeType: 'text/html',
            text: 'Extracted page body.',
          },
        },
        provenance,
      ),
    ).not.toThrow();
  });

  it('accepts extraction without cache validators (pasted text)', () => {
    expect(() =>
      contract.validateOutput(
        {
          ...baseState,
          extracted: { mimeType: 'text/plain', text: 'Pasted text.' },
        },
        provenance,
      ),
    ).not.toThrow();
  });

  it('still rejects an unknown field on extracted', () => {
    expect(() =>
      contract.validateOutput(
        {
          ...baseState,
          extracted: {
            mimeType: 'text/plain',
            text: 'Pasted text.',
            unexpected: 'value',
          },
        },
        provenance,
      ),
    ).toThrow('Action contract output validation failed');
  });
});

describe('search_knowledge output contract', () => {
  const action = getActionDefinition('search_knowledge');
  const contract = compileActionContract('search_knowledge', {
    inputSchema: (action?.inputSchema ?? {}) as ActionContractJsonSchema,
    outputSchema: (action?.outputSchema ?? {}) as ActionContractJsonSchema,
  });
  const provenance = {
    nodeId: 'execute-tool',
    runId: 'run-search',
    workflowId: 'agent.tool.search_knowledge',
    workflowVersionId: 'v1',
  };
  const citation = {
    kind: 'DOCUMENT',
    purpose: 'BRAND_TRUTH',
    sourceId: 'source-1',
    title: 'Pricing',
    version: 1,
    versionId: 'version-1',
  };
  const search = (passages: unknown[]) => ({
    creditsUsed: 0,
    data: { message: 'Found passages.', passages, query: 'pricing' },
    success: true,
  });

  it('accepts a passage with the time its hit carries and one without', () => {
    expect(() =>
      contract.validateOutput(
        search([
          {
            citation,
            content: 'Plans start at $29',
            occurredAt: '2026-09-02T00:00:00.000Z',
            relevance: 0.9,
          },
          { citation, content: 'Annual billing is discounted', relevance: 0.7 },
        ]),
        provenance,
      ),
    ).not.toThrow();
  });

  it('still refuses a passage field the contract does not declare', () => {
    expect(() =>
      contract.validateOutput(
        search([{ citation, content: 'x', relevance: 0.5, undeclared: true }]),
        provenance,
      ),
    ).toThrow('Action contract output validation failed');
  });
});

describe('videoGen input contract', () => {
  it('accepts the provider aspect_ratio field', () => {
    const action = getActionDefinition('videoGen');
    const contract = compileActionContract('videoGen', {
      inputSchema: (action?.inputSchema ?? {}) as ActionContractJsonSchema,
      outputSchema: (action?.outputSchema ?? {}) as ActionContractJsonSchema,
    });

    expect(() =>
      contract.validateInput(
        {
          aspect_ratio: '9:16',
          model: 'alibaba/happywan',
          prompt: 'Talk to camera',
        },
        {
          nodeId: 'generate-ugc-video',
          runId: 'run-1',
          workflowId: 'wf-1',
          workflowVersionId: 'v1',
        },
      ),
    ).not.toThrow();
  });
});
