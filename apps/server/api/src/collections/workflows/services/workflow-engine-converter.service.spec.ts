import {
  prepareWorkflowRunGraph,
  WorkflowEngineConverterService,
} from '@api/collections/workflows/services/workflow-engine-converter.service';
import {
  buildHiddenSystemWorkflowMetadata,
  HIDDEN_SYSTEM_WORKFLOW_SOURCE_TYPE,
  SYSTEM_WORKFLOW_METADATA_KEY,
  SYSTEM_WORKFLOW_PRINCIPAL_ID,
} from '@api/collections/workflows/system-workflow.contract';
import { WorkflowMissingInputException } from '@api/helpers/exceptions/workflow-missing-input/workflow-missing-input.exception';
import type { ExecutableWorkflow } from '@genfeedai/workflows/engine';
import { describe, expect, it } from 'vitest';

describe('WorkflowEngineConverterService event isolation', () => {
  const converter = new WorkflowEngineConverterService();

  it('keeps shared workflow events enabled for tenant-owned graphs', () => {
    expect(
      converter.convertToExecutableWorkflow({
        id: 'tenant-workflow',
        organizationId: 'tenant-org',
        userId: 'tenant-user',
      }).emitSharedEvents,
    ).toBe(true);
  });

  it('keeps the clip-chain step prices only for a run with a clip-chain hold', () => {
    const convert = (metadata: Record<string, unknown>) =>
      converter.convertToExecutableWorkflow({
        id: 'clip-chain',
        metadata,
        organizationId: 'tenant-org',
        userId: 'tenant-user',
      }).creditCosts;

    expect(
      convert({ credits: { reservationId: 'hold-1', reservedCredits: 40 } }),
    ).toEqual({ videoFrameExtract: 2, videoQa: 1, videoStitch: 1 });
    expect(convert({})).toBeUndefined();
  });

  it('disables shared workflow channels for a global hidden mirror', () => {
    expect(
      converter.convertToExecutableWorkflow({
        id: 'global-workflow',
        metadata: {
          sourceType: HIDDEN_SYSTEM_WORKFLOW_SOURCE_TYPE,
          [SYSTEM_WORKFLOW_METADATA_KEY]: buildHiddenSystemWorkflowMetadata({
            canonicalId: 'youtube-to-long-form-text',
          }),
        },
        organizationId: 'tenant-org',
        userId: 'tenant-user',
      }).emitSharedEvents,
    ).toBe(false);
  });
});

describe('WorkflowEngineConverterService customer classification', () => {
  const converter = new WorkflowEngineConverterService();

  it('classifies tenant-owned graphs as customer workflows', () => {
    expect(
      converter.convertToExecutableWorkflow({
        brandId: 'brand-1',
        id: 'tenant-workflow',
        organizationId: 'tenant-org',
        userId: 'tenant-user',
      }),
    ).toMatchObject({
      brandId: 'brand-1',
      isCustomerWorkflow: true,
    });
  });

  it('classifies hidden mirrors with system version owners as system workflows', () => {
    expect(
      converter.convertToExecutableWorkflow({
        currentVersion: {
          organizationId: SYSTEM_WORKFLOW_PRINCIPAL_ID,
          userId: SYSTEM_WORKFLOW_PRINCIPAL_ID,
        },
        id: 'global-workflow',
        metadata: {
          sourceType: HIDDEN_SYSTEM_WORKFLOW_SOURCE_TYPE,
          [SYSTEM_WORKFLOW_METADATA_KEY]: buildHiddenSystemWorkflowMetadata({
            canonicalId: 'youtube-to-long-form-text',
          }),
        },
        organizationId: 'tenant-org',
        userId: 'tenant-user',
      }).isCustomerWorkflow,
    ).toBe(false);
  });

  it('treats forged hidden metadata on a customer version as a customer workflow', () => {
    expect(
      converter.convertToExecutableWorkflow({
        currentVersion: {
          organizationId: 'tenant-org',
          userId: 'tenant-user',
        },
        id: 'forged-workflow',
        metadata: {
          sourceType: HIDDEN_SYSTEM_WORKFLOW_SOURCE_TYPE,
          [SYSTEM_WORKFLOW_METADATA_KEY]: buildHiddenSystemWorkflowMetadata({
            canonicalId: 'forged',
          }),
        },
        organizationId: 'tenant-org',
        userId: 'tenant-user',
      }).isCustomerWorkflow,
    ).toBe(true);
  });
});

describe('WorkflowEngineConverterService analytics brand resolution', () => {
  const converter = new WorkflowEngineConverterService();

  it.each([
    [{}, 'workflow-brand'],
    [{ brandId: 'node-brand' }, 'node-brand'],
  ])(
    'resolves the workflow brand without replacing an explicit node brand',
    (parameters, expectedBrandId) => {
      const workflow = converter.convertToExecutableWorkflow({
        brandId: 'workflow-brand',
        id: 'workflow',
        organizationId: 'organization',
        userId: 'user',
        nodes: [
          {
            id: 'analytics',
            position: { x: 0, y: 0 },
            type: 'genfeedAction',
            data: {
              label: 'Analytics',
              config: { actionId: 'analyticsFeedback', parameters },
            },
          },
        ],
      });

      expect(workflow.nodes[0]?.config).toEqual({
        actionId: 'analyticsFeedback',
        parameters: { brandId: expectedBrandId },
      });
    },
  );
});

describe('WorkflowEngineConverterService required runtime inputs', () => {
  const converter = new WorkflowEngineConverterService();

  // The synthetic review workflow of #11075: two required template inputs
  // feed a generation branch, and a Library Video input stands alone.
  const workflowDoc = {
    inputVariables: [
      {
        description: 'Camera angle for the generated visual',
        key: 'visualAngle',
        label: 'Visual angle',
        required: true,
        type: 'text',
      },
      {
        key: 'visualStyle',
        label: 'Visual style',
        required: true,
        type: 'select',
        validation: { options: ['Cinematic', 'Flat'] },
      },
    ],
    nodes: [
      {
        data: { config: { inputName: 'visualAngle' }, label: 'Angle' },
        id: 'angle-input',
        position: { x: 0, y: 0 },
        type: 'workflowInput',
      },
      {
        data: { config: { inputName: 'visualStyle' }, label: 'Style' },
        id: 'style-input',
        position: { x: 0, y: 80 },
        type: 'workflowInput',
      },
    ],
  };
  const executable = (): ExecutableWorkflow => ({
    edges: [
      { id: 'e1', source: 'angle-input', target: 'generate' },
      { id: 'e2', source: 'style-input', target: 'generate' },
    ],
    emitSharedEvents: true,
    id: 'wf-1',
    lockedNodeIds: [],
    nodes: [
      {
        config: {},
        id: 'angle-input',
        inputs: [],
        label: 'Angle',
        type: 'workflowInput',
      },
      {
        config: {},
        id: 'style-input',
        inputs: [],
        label: 'Style',
        type: 'workflowInput',
      },
      {
        config: {},
        id: 'generate',
        inputs: [],
        label: 'Generate',
        type: 'imageGen',
      },
      {
        config: {},
        id: 'video',
        inputs: [],
        label: 'Video',
        type: 'input-video',
      },
    ],
    organizationId: 'org-1',
    userId: 'user-1',
    versionId: 'v1',
  });
  const capture = (run: () => unknown): WorkflowMissingInputException => {
    try {
      run();
    } catch (error) {
      if (error instanceof WorkflowMissingInputException) return error;
      throw error;
    }
    throw new Error('expected the run to be rejected');
  };

  it('validates required inputs only on the selected variation and preserves omitted nodes for readback', () => {
    const document = {
      ...workflowDoc,
      nodes: workflowDoc.nodes.map((node, index) => ({
        ...node,
        data: {
          ...node.data,
          config: { ...node.data.config, variationIndex: index + 1 },
        },
      })),
    };
    const plan = prepareWorkflowRunGraph(converter, document, {
      variations: 1,
      visualAngle: 'high',
    });
    expect(plan.workflow.nodes.map((node) => node.id)).toEqual(['angle-input']);
    expect(plan.skippedNodes.map((node) => node.id)).toEqual(['style-input']);
    expect(() =>
      prepareWorkflowRunGraph(converter, document, {
        variations: 2,
        visualAngle: 'high',
      }),
    ).toThrow(WorkflowMissingInputException);
  });

  it.each([
    ['is left out', {}, 'brand-1'],
    ['is blank', { brandId: ' ' }, 'brand-1'],
    ['names a brand', { brandId: 'brand-2' }, 'brand-2'],
  ])(
    'picks the run brand when the brand input %s',
    (_how, inputs, expected) => {
      const document = {
        brandId: 'brand-1',
        inputVariables: [
          { key: 'brandId', label: 'Brand', required: true, type: 'text' },
        ],
        nodes: [
          {
            data: { config: { inputName: 'brandId' }, label: 'Brand' },
            id: 'brand-input',
            position: { x: 0, y: 0 },
            type: 'workflowInput',
          },
        ],
      };

      const { workflow } = prepareWorkflowRunGraph(converter, document, inputs);

      expect(workflow.nodes).toMatchObject([
        { cachedOutput: expected, id: 'brand-input' },
      ]);
    },
  );

  it('still asks for the brand when the workflow has none', () => {
    const document = {
      brandId: null,
      inputVariables: [
        { key: 'brandId', label: 'Brand', required: true, type: 'text' },
      ],
      nodes: [
        {
          data: { config: { inputName: 'brandId' }, label: 'Brand' },
          id: 'brand-input',
          position: { x: 0, y: 0 },
          type: 'workflowInput',
        },
      ],
    };

    const error = capture(() =>
      prepareWorkflowRunGraph(converter, document, {}),
    );

    expect(error.missingInputs).toMatchObject([{ name: 'brandId' }]);
  });

  it('lists every missing required input with its definition, not only the first', () => {
    const error = capture(() =>
      converter.applyRuntimeInputValues(workflowDoc, executable(), {}),
    );

    expect(error.getStatus()).toBe(400);
    expect(error.missingInputs).toEqual([
      {
        description: 'Camera angle for the generated visual',
        label: 'Visual angle',
        name: 'visualAngle',
        type: 'text',
      },
      {
        label: 'Visual style',
        name: 'visualStyle',
        type: 'select',
        validation: { options: ['Cinematic', 'Flat'] },
      },
    ]);
  });

  it('stops listing an input once its value is supplied', () => {
    const error = capture(() =>
      converter.applyRuntimeInputValues(workflowDoc, executable(), {
        visualAngle: 'low angle',
      }),
    );

    expect(error.missingInputs.map((input) => input.name)).toEqual([
      'visualStyle',
    ]);
  });

  it('accepts a run once every required input is supplied', () => {
    const result = converter.applyRuntimeInputValues(
      workflowDoc,
      executable(),
      { visualAngle: 'low angle', visualStyle: 'Cinematic' },
      { selectedNodeIds: ['generate'] },
    );

    expect(
      result.nodes.find((node) => node.id === 'angle-input')?.cachedOutput,
    ).toBe('low angle');
    expect(
      result.nodes.find((node) => node.id === 'style-input')?.cachedOutput,
    ).toBe('Cinematic');
  });

  it('fills an omitted optional input from its inputVariables default', () => {
    const result = converter.applyRuntimeInputValues(
      {
        ...workflowDoc,
        inputVariables: [
          ...workflowDoc.inputVariables,
          {
            defaultValue: 'Sitting at a tidy home desk.',
            key: 'setup',
            label: 'Setup',
            required: false,
            type: 'text',
          },
        ],
        nodes: [
          ...workflowDoc.nodes,
          {
            data: { config: { inputName: 'setup' }, label: 'Setup' },
            id: 'setup-input',
            position: { x: 0, y: 160 },
            type: 'workflowInput',
          },
        ],
      },
      {
        ...executable(),
        nodes: [
          ...executable().nodes,
          {
            config: {},
            id: 'setup-input',
            inputs: [],
            label: 'Setup',
            type: 'workflowInput',
          },
        ],
      },
      { visualAngle: 'low angle', visualStyle: 'Cinematic' },
    );

    expect(
      result.nodes.find((node) => node.id === 'setup-input')?.cachedOutput,
    ).toBe('Sitting at a tidy home desk.');
  });

  describe('an input named inside the settings of a step', () => {
    const inputVariables = [
      { key: 'topic', label: 'Topic', required: true, type: 'text' },
      { key: 'words', label: 'Length', required: false, type: 'number' },
      { key: 'tone', label: 'Tone', required: false, type: 'text' },
    ] as const;
    /** How a setting names an input. */
    const named = (key: string) => `\${${key}}`;
    const run = (dto: unknown, values: Record<string, unknown>) => {
      const document = {
        inputVariables: [...inputVariables],
        nodes: [
          {
            data: {
              config: {
                actionId: 'workflow.run-child',
                parameters: { childWorkflowId: 'article.generation', dto },
              },
              label: 'Write',
            },
            id: 'write',
            position: { x: 0, y: 0 },
            type: 'genfeedAction',
          },
        ],
      };
      const { nodes } = converter.applyRuntimeInputValues(
        document,
        converter.convertToExecutableWorkflow(document),
        values,
      );
      return (nodes[0].config.parameters as { dto: unknown }).dto;
    };

    it('takes the value of the run at any depth, keeping its type', () => {
      expect(
        run(
          {
            brief: {
              lines: [`About ${named('topic')}, in ${named('words')} words`],
            },
            prompt: named('topic'),
            targetWordCount: named('words'),
          },
          { topic: 'Bread', words: 4000 },
        ),
      ).toEqual({
        brief: { lines: ['About Bread, in 4000 words'] },
        prompt: 'Bread',
        targetWordCount: 4000,
      });
    });

    it('leaves nothing behind for an optional input that was left out', () => {
      expect(
        run(
          {
            keywords: [named('tone'), 'food'],
            prompt: `${named('topic')} ${named('tone')}`,
            tone: named('tone'),
          },
          { topic: 'Bread' },
        ),
      ).toStrictEqual({ keywords: ['food'], prompt: 'Bread ' });
    });

    it('keeps braces that name no input, and never reads a value again', () => {
      expect(
        run(
          { prompt: `${named('topic')} costs ${named('price')}` },
          { tone: 'x', topic: `${named('tone')} $& $1` },
        ),
      ).toEqual({ prompt: `${named('tone')} $& $1 costs ${named('price')}` });
    });

    it('asks for a required input that is only named there', () => {
      expect(
        capture(() => run({ prompt: named('topic') }, {})).missingInputs,
      ).toMatchObject([{ label: 'Topic', name: 'topic' }]);
    });

    it.each([null, '', '  '])(
      'asks for a required input sent as %j',
      (topic) => {
        expect(
          capture(() => run({ prompt: named('topic') }, { topic }))
            .missingInputs,
        ).toMatchObject([{ name: 'topic' }]);
      },
    );
  });

  describe('a required input a step reads by its key', () => {
    const start = (
      config: Record<string, unknown>,
      values: Record<string, unknown> = {},
      key = 'prompt',
    ) => {
      const document = {
        inputVariables: [
          { key, label: 'Prompt', required: true, type: 'text' },
        ],
        nodes: [
          {
            data: {
              config: { actionId: 'videoGen', ...config },
              inputVariableKeys: [key],
              label: 'Video',
            },
            id: 'video',
            position: { x: 0, y: 0 },
            type: 'genfeedAction',
          },
        ],
      };
      return converter.applyRuntimeInputValues(
        document,
        converter.convertToExecutableWorkflow(document),
        values,
      ).nodes[0].config;
    };

    it('is asked for when nothing supplies it', () => {
      expect(capture(() => start({})).missingInputs).toMatchObject([
        { label: 'Prompt', name: 'prompt' },
      ]);
    });

    it('is not asked for when the step already has a value', () => {
      expect(start({ parameters: { prompt: 'A boat' } })).toMatchObject({
        parameters: { prompt: 'A boat' },
      });
      expect(start({}, { prompt: 'A boat' })).toMatchObject({
        prompt: 'A boat',
      });
    });

    it('is asked for when it is named like a property of every object', () => {
      expect(
        capture(() => start({}, {}, 'constructor')).missingInputs,
      ).toMatchObject([{ name: 'constructor' }]);
    });
  });

  it('requires only the inputs a selected node depends on', () => {
    const error = capture(() =>
      converter.applyRuntimeInputValues(
        workflowDoc,
        executable(),
        { visualAngle: 'low angle' },
        { selectedNodeIds: ['generate'] },
      ),
    );

    expect(error.missingInputs.map((input) => input.name)).toEqual([
      'visualStyle',
    ]);
  });

  it('does not ask a selected node that reads no input for the other branch inputs', () => {
    const result = converter.applyRuntimeInputValues(
      workflowDoc,
      executable(),
      {},
      { selectedNodeIds: ['video'] },
    );

    expect(result.nodes.map((node) => node.id)).toEqual(['generate', 'video']);
    expect(result.edges).toEqual([]);
  });
});
