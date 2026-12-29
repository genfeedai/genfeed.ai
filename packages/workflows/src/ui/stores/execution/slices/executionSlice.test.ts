import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  WorkflowUIHttpClient,
  WorkflowUIRunRequest,
} from '../../../provider/types';
import { useSettingsStore } from '../../settingsStore';
import { useUIStore } from '../../uiStore';
import { configureWorkflowPersistence } from '../../workflow/workflowPersistence';
import { useWorkflowStore } from '../../workflow/workflowStore';
import {
  configureExecutionHttpClient,
  configureRunConfirmation,
} from '../executionApi';
import { useExecutionStore } from '../executionStore';
import type { NodeExecution } from '../types';

class StubEventSource {
  static instances: StubEventSource[] = [];
  onerror: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  readonly url: string;
  isClosed = false;

  constructor(url: string) {
    this.url = url;
    StubEventSource.instances.push(this);
  }

  close(): void {
    this.isClosed = true;
  }
}

const post = vi.fn();
const httpClient: WorkflowUIHttpClient = {
  post: post as WorkflowUIHttpClient['post'],
};

function seedValidWorkflow(): string {
  const promptId = useWorkflowStore
    .getState()
    .addNode('promptConstructor', { x: 0, y: 0 });
  const imageId = useWorkflowStore
    .getState()
    .addNode('imageGen', { x: 300, y: 0 });
  useWorkflowStore
    .getState()
    .updateNodeData(promptId, { outputText: 'a castle' });
  useWorkflowStore.setState((state) => ({
    edges: [
      ...state.edges,
      {
        id: `${promptId}-${imageId}`,
        source: promptId,
        sourceHandle: 'text',
        target: imageId,
        targetHandle: 'prompt',
      },
    ],
  }));
  return imageId;
}

beforeEach(() => {
  vi.stubGlobal('EventSource', StubEventSource);
  StubEventSource.instances = [];
  post.mockResolvedValue({ id: 'exec-1', nodeResults: [], status: 'running' });
  configureExecutionHttpClient(httpClient);
  configureWorkflowPersistence({
    create: vi.fn().mockResolvedValue({
      edgeStyle: 'default',
      edges: [],
      id: 'wf-1',
      label: 'Saved',
      nodes: [],
    }),
    delete: vi.fn(),
    duplicate: vi.fn(),
    getAll: vi.fn(),
    getById: vi.fn(),
    update: vi.fn().mockResolvedValue({
      edgeStyle: 'default',
      edges: [],
      id: 'wf-1',
      label: 'Saved',
      nodes: [],
    }),
  });
  useWorkflowStore.setState({
    edges: [],
    groups: [],
    isDirty: false,
    nodes: [],
    selectedNodeIds: [],
    workflowId: 'wf-1',
    workflowName: 'Test',
  });
  useExecutionStore.setState({
    activeNodeExecutions: new Map(),
    actualCost: 0,
    currentNodeId: null,
    debugPayloads: [],
    eventSource: null,
    executingNodeIds: [],
    executionId: null,
    isRunning: false,
    jobs: new Map(),
    lastFailedNodeId: null,
    missingInputRequest: null,
    validationErrors: null,
  });
  useSettingsStore.setState({ debugMode: false });
  useUIStore.setState({ showDebugPanel: false });
});

afterEach(() => {
  configureExecutionHttpClient(undefined);
  configureRunConfirmation(undefined);
  configureWorkflowPersistence(undefined);
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('executionSlice — executeWorkflow', () => {
  it('stores validation errors instead of executing an invalid workflow', async () => {
    await useExecutionStore.getState().executeWorkflow();

    expect(post).not.toHaveBeenCalled();
    expect(useExecutionStore.getState().validationErrors?.isValid).toBe(false);
  });

  it('executes a valid workflow and subscribes to updates', async () => {
    seedValidWorkflow();

    await useExecutionStore.getState().executeWorkflow();

    expect(post).toHaveBeenCalledWith(
      '/workflows/wf-1/execute',
      { debugMode: false },
      { headers: {} },
    );
    const state = useExecutionStore.getState();
    expect(state.isRunning).toBe(true);
    expect(state.executionId).toBe('exec-1');
    expect(StubEventSource.instances).toHaveLength(1);
  });

  it('saves a dirty workflow before executing', async () => {
    seedValidWorkflow();
    useWorkflowStore.setState({ isDirty: true });

    await useExecutionStore.getState().executeWorkflow();

    expect(useWorkflowStore.getState().isDirty).toBe(false);
    expect(post).toHaveBeenCalled();
  });

  it('does nothing when already running', async () => {
    useExecutionStore.setState({ isRunning: true });
    await useExecutionStore.getState().executeWorkflow();
    expect(post).not.toHaveBeenCalled();
  });

  it('opens the debug panel in debug mode', async () => {
    seedValidWorkflow();
    useSettingsStore.setState({ debugMode: true });

    await useExecutionStore.getState().executeWorkflow();

    expect(useUIStore.getState().showDebugPanel).toBe(true);
    expect(post).toHaveBeenCalledWith(
      '/workflows/wf-1/execute',
      { debugMode: true },
      { headers: {} },
    );
  });

  it('reports a failed start as a validation error', async () => {
    seedValidWorkflow();
    post.mockRejectedValueOnce(new Error('server exploded'));

    await useExecutionStore.getState().executeWorkflow();

    const state = useExecutionStore.getState();
    expect(state.isRunning).toBe(false);
    expect(state.validationErrors?.errors[0].message).toBe('server exploded');
  });
});

describe('executionSlice — executeSelectedNodes', () => {
  it('requires a selection', async () => {
    await useExecutionStore.getState().executeSelectedNodes();

    expect(post).not.toHaveBeenCalled();
    expect(
      useExecutionStore.getState().validationErrors?.errors[0].message,
    ).toBe('No nodes selected');
  });

  it('executes the selected nodes', async () => {
    const imageId = seedValidWorkflow();
    useWorkflowStore.setState({ selectedNodeIds: [imageId] });

    await useExecutionStore.getState().executeSelectedNodes();

    expect(post).toHaveBeenCalledWith(
      '/workflows/wf-1/execute',
      { debugMode: false, selectedNodeIds: [imageId] },
      { headers: {} },
    );
    expect(useExecutionStore.getState().executingNodeIds).toEqual([imageId]);
    expect(useExecutionStore.getState().isRunning).toBe(true);
  });

  it('reports a failed partial start', async () => {
    const imageId = seedValidWorkflow();
    useWorkflowStore.setState({ selectedNodeIds: [imageId] });
    post.mockRejectedValueOnce(new Error('partial down'));

    await useExecutionStore.getState().executeSelectedNodes();

    expect(useExecutionStore.getState().isRunning).toBe(false);
    expect(
      useExecutionStore.getState().validationErrors?.errors[0].message,
    ).toBe('partial down');
  });
});

describe('executionSlice — executeNode', () => {
  it('starts an independent node execution', async () => {
    const imageId = seedValidWorkflow();

    await useExecutionStore.getState().executeNode(imageId);

    expect(post).toHaveBeenCalledWith(
      '/workflows/wf-1/execute',
      { debugMode: false, selectedNodeIds: [imageId] },
      { headers: {} },
    );
    expect(useExecutionStore.getState().isNodeExecuting(imageId)).toBe(true);
    expect(useExecutionStore.getState().isRunning).toBe(false);
  });

  it('starts without the question a workflow run asks', async () => {
    const imageId = seedValidWorkflow();
    configureRunConfirmation(async () => false);

    await useExecutionStore.getState().executeNode(imageId);

    expect(useExecutionStore.getState().isNodeExecuting(imageId)).toBe(true);
  });

  it('marks the node errored when the start fails', async () => {
    const imageId = seedValidWorkflow();
    post.mockRejectedValueOnce(new Error('no capacity'));

    await useExecutionStore.getState().executeNode(imageId);

    const node = useWorkflowStore.getState().getNodeById(imageId);
    expect(node?.data.status).toBe('error');
    expect(node?.data.error).toBe('no capacity');
    expect(useExecutionStore.getState().isNodeExecuting(imageId)).toBe(false);
  });
});

describe('executionSlice — stop and reset', () => {
  it('stopExecution closes the stream and posts a stop', async () => {
    seedValidWorkflow();
    await useExecutionStore.getState().executeWorkflow();
    const source = StubEventSource.instances[0];
    post.mockClear();
    post.mockResolvedValue({});

    useExecutionStore.getState().stopExecution();

    expect(source.isClosed).toBe(true);
    expect(post).toHaveBeenCalledWith('/executions/exec-1/stop');
    const state = useExecutionStore.getState();
    expect(state.isRunning).toBe(false);
    expect(state.eventSource).toBeNull();
  });

  it('stopNodeExecution closes only the node stream and resets the node', async () => {
    const imageId = seedValidWorkflow();
    await useExecutionStore.getState().executeNode(imageId);
    const source = StubEventSource.instances[0];
    post.mockClear();
    post.mockResolvedValue({});

    useExecutionStore.getState().stopNodeExecution(imageId);

    expect(source.isClosed).toBe(true);
    expect(post).toHaveBeenCalledWith('/executions/exec-1/stop');
    expect(useExecutionStore.getState().isNodeExecuting(imageId)).toBe(false);
    expect(useWorkflowStore.getState().getNodeById(imageId)?.data.status).toBe(
      'idle',
    );
  });

  it('stopNodeExecution without an active execution still resets the node', () => {
    const imageId = seedValidWorkflow();

    useExecutionStore.getState().stopNodeExecution(imageId);

    expect(post).not.toHaveBeenCalled();
    expect(useWorkflowStore.getState().getNodeById(imageId)?.data.status).toBe(
      'idle',
    );
  });

  it('resetExecution closes every stream and clears state', () => {
    const mainSource = new StubEventSource('main');
    const nodeSource = new StubEventSource('node');
    useExecutionStore.setState({
      activeNodeExecutions: new Map<string, NodeExecution>([
        [
          'node-1',
          {
            eventSource: nodeSource as unknown as EventSource,
            executionId: 'exec-2',
            nodeIds: ['node-1'],
          },
        ],
      ]),
      eventSource: mainSource as unknown as EventSource,
      executionId: 'exec-1',
      isRunning: true,
      lastFailedNodeId: 'node-1',
    });

    useExecutionStore.getState().resetExecution();

    expect(mainSource.isClosed).toBe(true);
    expect(nodeSource.isClosed).toBe(true);
    const state = useExecutionStore.getState();
    expect(state.executionId).toBeNull();
    expect(state.isRunning).toBe(false);
    expect(state.activeNodeExecutions.size).toBe(0);
    expect(state.lastFailedNodeId).toBeNull();
  });
});

describe('executionSlice — resumeFromFailed', () => {
  it('does nothing without a failed node', async () => {
    await useExecutionStore.getState().resumeFromFailed();
    expect(post).not.toHaveBeenCalled();
  });

  it('reports resume readiness via canResumeFromFailed', () => {
    expect(useExecutionStore.getState().canResumeFromFailed()).toBe(false);

    useExecutionStore.setState({
      executionId: 'exec-1',
      lastFailedNodeId: 'node-1',
    });
    expect(useExecutionStore.getState().canResumeFromFailed()).toBe(true);

    useExecutionStore.setState({ isRunning: true });
    expect(useExecutionStore.getState().canResumeFromFailed()).toBe(false);
  });

  it('re-executes after a failure and clears the failed marker', async () => {
    const imageId = seedValidWorkflow();
    useExecutionStore.setState({
      executionId: 'exec-0',
      lastFailedNodeId: imageId,
    });

    await useExecutionStore.getState().resumeFromFailed();

    expect(post).toHaveBeenCalledWith(
      '/workflows/wf-1/execute',
      { debugMode: false },
      { headers: {} },
    );
    const state = useExecutionStore.getState();
    expect(state.executionId).toBe('exec-1');
    expect(state.lastFailedNodeId).toBeNull();
    expect(state.isRunning).toBe(true);
  });

  it('reports resume failures', async () => {
    const imageId = seedValidWorkflow();
    useExecutionStore.setState({
      executionId: 'exec-0',
      lastFailedNodeId: imageId,
    });
    post.mockRejectedValueOnce(new Error('resume broken'));

    await useExecutionStore.getState().resumeFromFailed();

    expect(useExecutionStore.getState().isRunning).toBe(false);
    expect(
      useExecutionStore.getState().validationErrors?.errors[0].message,
    ).toBe('resume broken');
  });
});

describe('executionSlice — misc', () => {
  it('clearValidationErrors resets errors', () => {
    useExecutionStore.setState({
      validationErrors: { errors: [], isValid: false, warnings: [] },
    });
    useExecutionStore.getState().clearValidationErrors();
    expect(useExecutionStore.getState().validationErrors).toBeNull();
  });
});

describe('jobSlice', () => {
  it('addJob, updateJob and getJobByNodeId manage jobs', () => {
    useExecutionStore.getState().addJob('node-1', 'pred-1');

    let job = useExecutionStore.getState().getJobByNodeId('node-1');
    expect(job?.status).toBe('pending');

    useExecutionStore.getState().updateJob('pred-1', {
      progress: 50,
      status: 'processing',
    });
    job = useExecutionStore.getState().getJobByNodeId('node-1');
    expect(job?.status).toBe('processing');
    expect(job?.progress).toBe(50);

    expect(useExecutionStore.getState().getJobByNodeId('zzz')).toBeUndefined();
  });

  it('updateJob ignores unknown prediction ids', () => {
    useExecutionStore.getState().updateJob('missing', { progress: 10 });
    expect(useExecutionStore.getState().jobs.size).toBe(0);
  });

  it('debug payload helpers append and clear', () => {
    useExecutionStore.getState().addDebugPayload({
      input: {},
      model: 'm',
      nodeId: 'n',
      nodeName: 'N',
      nodeType: 'llm',
      timestamp: 't',
    });
    expect(useExecutionStore.getState().debugPayloads).toHaveLength(1);

    useExecutionStore.getState().clearDebugPayloads();
    expect(useExecutionStore.getState().debugPayloads).toEqual([]);
  });
});

describe('executionSlice — missing required inputs', () => {
  const missingInputs = [
    { label: 'Visual angle', name: 'visualAngle', type: 'text' },
    { label: 'Visual style', name: 'visualStyle', type: 'text' },
  ];
  /** What the API client throws for the API's typed 400. */
  const missingInputError = () =>
    Object.assign(new Error('Missing required workflow inputs'), {
      data: {
        errors: [
          {
            code: 'WORKFLOW_MISSING_INPUT',
            detail:
              'Missing required workflow inputs: visualAngle, visualStyle',
            meta: { missingInputs },
            status: '400',
          },
        ],
      },
    });

  it('keeps a refused selected run as a request for the missing inputs, not an error', async () => {
    const imageId = seedValidWorkflow();
    useWorkflowStore.setState({ selectedNodeIds: [imageId] });
    post.mockRejectedValueOnce(missingInputError());

    await useExecutionStore.getState().executeSelectedNodes();

    const state = useExecutionStore.getState();
    expect(state.missingInputRequest).toEqual({
      inputValues: {},
      missingInputs,
      target: { kind: 'selected' },
    });
    expect(state.isRunning).toBe(false);
    expect(state.executingNodeIds).toEqual([]);
    expect(state.validationErrors).toBeNull();
  });

  it('runs the same selection again with the entered values', async () => {
    const imageId = seedValidWorkflow();
    useWorkflowStore.setState({ selectedNodeIds: [imageId] });
    post.mockRejectedValueOnce(missingInputError());
    await useExecutionStore.getState().executeSelectedNodes();

    await useExecutionStore
      .getState()
      .submitMissingInputs({ visualAngle: 'low angle', visualStyle: 'Flat' });

    expect(post).toHaveBeenLastCalledWith(
      '/workflows/wf-1/execute',
      {
        debugMode: false,
        inputValues: { visualAngle: 'low angle', visualStyle: 'Flat' },
        selectedNodeIds: [imageId],
      },
      { headers: {} },
    );
    expect(useExecutionStore.getState().missingInputRequest).toBeNull();
    expect(useExecutionStore.getState().isRunning).toBe(true);
  });

  it('asks again when the run is still missing an input', async () => {
    const imageId = seedValidWorkflow();
    useWorkflowStore.setState({ selectedNodeIds: [imageId] });
    post.mockRejectedValue(missingInputError());
    await useExecutionStore.getState().executeSelectedNodes();

    await useExecutionStore
      .getState()
      .submitMissingInputs({ visualAngle: 'low angle' });

    expect(useExecutionStore.getState().missingInputRequest).toMatchObject({
      inputValues: { visualAngle: 'low angle' },
      missingInputs,
    });
    expect(useExecutionStore.getState().isRunning).toBe(false);
  });

  it('sends nothing when the request is dismissed', async () => {
    const imageId = seedValidWorkflow();
    useWorkflowStore.setState({ selectedNodeIds: [imageId] });
    post.mockRejectedValueOnce(missingInputError());
    await useExecutionStore.getState().executeSelectedNodes();
    post.mockClear();

    useExecutionStore.getState().dismissMissingInputs();
    await useExecutionStore
      .getState()
      .submitMissingInputs({ visualAngle: 'x' });

    expect(post).not.toHaveBeenCalled();
    expect(useExecutionStore.getState().missingInputRequest).toBeNull();
  });

  it('asks for the inputs of a full run and sends it again with them', async () => {
    seedValidWorkflow();
    post.mockRejectedValueOnce(missingInputError());

    await useExecutionStore.getState().executeWorkflow();
    expect(useExecutionStore.getState().missingInputRequest?.target).toEqual({
      kind: 'workflow',
    });

    await useExecutionStore
      .getState()
      .submitMissingInputs({ visualAngle: 'low angle', visualStyle: 'Flat' });

    expect(post).toHaveBeenLastCalledWith(
      '/workflows/wf-1/execute',
      {
        debugMode: false,
        inputValues: { visualAngle: 'low angle', visualStyle: 'Flat' },
      },
      { headers: {} },
    );
  });

  it('asks for the inputs of a single node run without marking the node failed', async () => {
    const imageId = seedValidWorkflow();
    post.mockRejectedValueOnce(missingInputError());

    await useExecutionStore.getState().executeNode(imageId);

    expect(useExecutionStore.getState().missingInputRequest?.target).toEqual({
      kind: 'node',
      nodeId: imageId,
    });
    expect(
      useWorkflowStore.getState().getNodeById(imageId)?.data.status,
    ).not.toBe('error');
  });
});

describe('executionSlice — asking before a run', () => {
  const starts: Array<
    [string, (imageId: string) => Promise<void>, (imageId: string) => object]
  > = [
    [
      'the whole workflow',
      () =>
        useExecutionStore
          .getState()
          .executeWorkflow({ inputValues: { topic: 'cats' }, runs: 3 }),
      () => ({ inputValues: { topic: 'cats' }, runs: 3, workflowId: 'wf-1' }),
    ],
    [
      'the selected steps',
      (imageId) => {
        useWorkflowStore.setState({ selectedNodeIds: [imageId] });
        return useExecutionStore.getState().executeSelectedNodes();
      },
      (imageId) => ({
        inputValues: {},
        nodeIds: [imageId],
        runs: 1,
        workflowId: 'wf-1',
      }),
    ],
    [
      'a resumed run',
      (imageId) => {
        useExecutionStore.setState({
          executionId: 'exec-0',
          lastFailedNodeId: imageId,
        });
        return useExecutionStore.getState().resumeFromFailed();
      },
      () => ({ inputValues: {}, runs: 1, workflowId: 'wf-1' }),
    ],
  ];

  it.each(starts)(
    'starts %s only once the operator agrees',
    async (_name, start, asked) => {
      const imageId = seedValidWorkflow();
      const questions: WorkflowUIRunRequest[] = [];
      let answer: (mayRun: boolean) => void = () => {};
      configureRunConfirmation((request) => {
        questions.push(request);
        return new Promise((resolve) => {
          answer = resolve;
        });
      });

      const started = start(imageId);
      await vi.waitFor(() => expect(questions).toEqual([asked(imageId)]));
      // A second click while the question is open neither asks nor starts.
      await useExecutionStore.getState().executeWorkflow();
      expect(questions).toHaveLength(1);
      expect(post.mock.calls).toEqual([]);

      answer(true);
      await started;
      expect(post.mock.calls).toHaveLength(1);
      expect(useExecutionStore.getState().executionId).toBe('exec-1');
    },
  );

  it.each(starts)(
    'starts nothing when %s is declined, and can be asked again',
    async (_name, start) => {
      const imageId = seedValidWorkflow();
      useWorkflowStore
        .getState()
        .updateNodeData(imageId, { outputImage: 'earlier.png' });
      configureRunConfirmation(async () => false);

      await start(imageId);

      expect(post.mock.calls).toEqual([]);
      expect(useExecutionStore.getState().isRunning).toBe(false);
      expect(
        useWorkflowStore.getState().nodes.find(({ id }) => id === imageId)
          ?.data,
      ).toMatchObject({ outputImage: 'earlier.png' });

      configureRunConfirmation(async () => true);
      await start(imageId);
      expect(post.mock.calls).toHaveLength(1);
    },
  );

  it('starts nothing when the question cannot be asked', async () => {
    seedValidWorkflow();
    configureRunConfirmation(async () => {
      throw new Error('no dialog');
    });

    await useExecutionStore.getState().executeWorkflow();

    expect(post.mock.calls).toEqual([]);
    expect(useExecutionStore.getState().isRunning).toBe(false);
  });
});
