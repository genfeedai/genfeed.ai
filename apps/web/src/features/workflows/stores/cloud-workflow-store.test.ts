import { WorkflowLifecycle } from '@genfeedai/contracts';
import { useWorkflowStore } from '@genfeedai/workflows/ui/stores';
import { logger } from '@services/core/logger.service';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  CloudWorkflowData,
  WorkflowApiService,
} from '../services/workflow-api';
import { useCloudWorkflowStore } from './cloud-workflow-store';

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn(), warn: vi.fn() },
}));

function createService() {
  const archive = vi.fn();
  const get = vi.fn();
  const listBrands = vi.fn();
  const publish = vi.fn();
  const create = vi.fn();
  const update = vi.fn();

  return {
    archive,
    get,
    listBrands,
    publish,
    create,
    update,
    service: {
      archive,
      get,
      listBrands,
      publish,
      create,
      update,
    } as unknown as WorkflowApiService,
  };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function savedWorkflow(): CloudWorkflowData {
  return {
    id: 'wf-1',
    label: 'Sfsfsd',
    nodes: [],
    edges: [],
    edgeStyle: 'default',
    inputVariables: [],
    lifecycle: WorkflowLifecycle.DRAFT,
    organizationId: 'org-1',
    createdAt: '2026-09-15T00:00:00Z',
    updatedAt: '2026-09-15T00:00:00Z',
  };
}

const oneNode = [
  { data: {}, id: 'n1', position: { x: 0, y: 0 }, type: 'prompt' },
];

describe('useCloudWorkflowStore.saveToCloud', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useWorkflowStore.setState({
      edgeStyle: 'default',
      edges: [],
      groups: [],
      isDirty: true,
      isSaving: false,
      nodes: [],
      workflowId: null,
      workflowName: 'Sfsfsd',
    });
    useCloudWorkflowStore.setState({
      cloudError: null,
      pendingSave: null,
      inputVariables: [],
      lifecycle: WorkflowLifecycle.DRAFT,
      pendingBrandId: 'brand-shipshit',
      pendingCreateMetadata: null,
      pendingTemplateId: null,
      workflowId: null,
    });
  });

  it('publishes the current graph before the debounce timer fires', async () => {
    const { service, update, publish } = createService();
    useWorkflowStore.setState({ workflowId: 'wf-1', nodes: oneNode as never });
    useCloudWorkflowStore.setState({ workflowId: 'wf-1' });
    let persisted = 'original';
    let published: string | undefined;
    update.mockImplementation(async (_id, data) => {
      persisted = data.nodes[0].id;
      return savedWorkflow();
    });
    publish.mockImplementation(async () => {
      published = persisted;
      return { ...savedWorkflow(), lifecycle: WorkflowLifecycle.PUBLISHED };
    });
    await useCloudWorkflowStore.getState().publishWorkflow(service);
    expect(published).toBe('n1');
  });

  it('a run joining an autosave waits for the trailing edit too', async () => {
    const { service, update } = createService();
    const gate = createDeferred<void>();
    useWorkflowStore.setState({ workflowId: 'wf-1', nodes: oneNode as never });
    useCloudWorkflowStore.setState({ workflowId: 'wf-1' });
    let persisted = 'original';
    update.mockImplementation(async (_id, data) => {
      await gate.promise;
      persisted = data.nodes[0].id;
      return savedWorkflow();
    });
    const write = useCloudWorkflowStore.getState().saveToCloud(service);
    useWorkflowStore.setState({
      nodes: [{ ...oneNode[0], id: 'latest' }] as never,
    });
    const run = useCloudWorkflowStore
      .getState()
      .saveToCloud(service)
      .then(() => persisted);
    await Promise.resolve();
    gate.resolve();
    await expect(run).resolves.toBe('latest');
    await write;
  });

  it('publishes the assigned ID when Publish joins the initial create', async () => {
    const { service, create, publish } = createService();
    useWorkflowStore.setState({ nodes: oneNode as never });
    const creation = createDeferred<CloudWorkflowData>();
    create.mockReturnValue(creation.promise);
    let publishedId: string | undefined;
    publish.mockImplementation(async (id) => {
      publishedId = id;
      return { ...savedWorkflow(), lifecycle: WorkflowLifecycle.PUBLISHED };
    });
    const save = useCloudWorkflowStore.getState().saveToCloud(service);
    const publishing = useCloudWorkflowStore
      .getState()
      .publishWorkflow(service);
    creation.resolve(savedWorkflow());
    await Promise.all([save, publishing]);
    expect(publishedId).toBe('wf-1');
    expect(useCloudWorkflowStore.getState().lifecycle).toBe(
      WorkflowLifecycle.PUBLISHED,
    );
  });

  it('keeps the workflow in draft if the pending write fails', async () => {
    const { service, update, publish } = createService();
    useWorkflowStore.setState({ workflowId: 'wf-1', nodes: oneNode as never });
    useCloudWorkflowStore.setState({ workflowId: 'wf-1' });
    update.mockRejectedValue(new Error('offline'));
    publish.mockResolvedValue({
      ...savedWorkflow(),
      lifecycle: WorkflowLifecycle.PUBLISHED,
    });
    const save = useCloudWorkflowStore.getState().saveToCloud(service);
    const publishing = useCloudWorkflowStore
      .getState()
      .publishWorkflow(service);
    const results = await Promise.allSettled([save, publishing]);
    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected']);
    expect(useCloudWorkflowStore.getState().lifecycle).toBe(
      WorkflowLifecycle.DRAFT,
    );
    expect(useWorkflowStore.getState().isDirty).toBe(true);
  });

  it.each([
    'archiveWorkflow',
    'publishWorkflow',
    'loadFromCloud',
    'loadBrands',
  ] as const)(
    'propagates %s failures without logging in the store',
    async (action) => {
      const error = new Error('Request failed');
      const { service, archive, get, listBrands, publish } = createService();
      useWorkflowStore.setState({ isDirty: false });
      for (const request of [archive, get, listBrands, publish])
        request.mockRejectedValue(error);
      useCloudWorkflowStore.setState({
        workflowId: 'wf-1',
        brands: [],
        isBrandsLoading: false,
      });
      const request =
        action === 'loadFromCloud'
          ? useCloudWorkflowStore.getState()[action]('wf-1', service)
          : useCloudWorkflowStore.getState()[action](service);
      await expect(request).rejects.toBe(error);
      expect(logger.error).not.toHaveBeenCalled();
      expect(useCloudWorkflowStore.getState().isBrandsLoading).toBe(false);
      expect(useCloudWorkflowStore.getState().isCloudLoading).toBe(false);
    },
  );

  it('creates with the current brand so the library list can find it', async () => {
    useWorkflowStore.setState({ nodes: oneNode as never });
    const { create, service } = createService();
    create.mockResolvedValue({
      id: 'wf-created',
      inputVariables: [],
      label: 'Sfsfsd',
    });

    await useCloudWorkflowStore.getState().saveToCloud(service);

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        brandId: 'brand-shipshit',
        label: 'Sfsfsd',
      }),
    );
    expect(useWorkflowStore.getState().workflowId).toBe('wf-created');
    expect(useCloudWorkflowStore.getState().workflowId).toBe('wf-created');
    expect(useWorkflowStore.getState().isDirty).toBe(false);
  });

  it('does not mark the canvas saved when create returns no id', async () => {
    useWorkflowStore.setState({ nodes: oneNode as never });
    const { create, service } = createService();
    create.mockResolvedValue({
      id: '',
      inputVariables: [],
      label: 'Sfsfsd',
    });

    await expect(
      useCloudWorkflowStore.getState().saveToCloud(service),
    ).rejects.toThrow('Workflow save did not return an id');
    expect(useWorkflowStore.getState().isDirty).toBe(true);
    expect(useWorkflowStore.getState().workflowId).toBeNull();
  });

  it('never creates a workflow that has no nodes and has not been saved yet', async () => {
    // nodes stays [] and workflowId stays null from beforeEach
    const { create, service } = createService();

    await useCloudWorkflowStore.getState().saveToCloud(service);

    expect(create).not.toHaveBeenCalled();
    expect(useWorkflowStore.getState().workflowId).toBeNull();
    expect(useCloudWorkflowStore.getState().workflowId).toBeNull();
  });

  it('still saves an already-saved workflow that has been emptied of nodes', async () => {
    useWorkflowStore.setState({ nodes: [], workflowId: 'wf-existing' });
    useCloudWorkflowStore.setState({ workflowId: 'wf-existing' });
    const { service, update } = createService();
    update.mockResolvedValue({
      id: 'wf-existing',
      inputVariables: [],
      label: 'Sfsfsd',
    });

    await useCloudWorkflowStore.getState().saveToCloud(service);

    expect(update).toHaveBeenCalledWith(
      'wf-existing',
      expect.objectContaining({ nodes: [] }),
    );
    expect(useWorkflowStore.getState().isDirty).toBe(false);
  });

  it('coalesces a repeated save request when the durable payload is unchanged', async () => {
    useWorkflowStore.setState({ nodes: oneNode as never, workflowId: 'wf-1' });
    useCloudWorkflowStore.setState({ workflowId: 'wf-1' });
    const { service, update } = createService();

    const deferredFirst = createDeferred<CloudWorkflowData>();
    update.mockImplementationOnce(() => deferredFirst.promise);
    update.mockResolvedValueOnce({
      id: 'wf-1',
      inputVariables: [],
      label: 'Sfsfsd',
    });

    const firstSave = useCloudWorkflowStore.getState().saveToCloud(service);

    const repeated = useCloudWorkflowStore.getState().saveToCloud(service);

    expect(update).toHaveBeenCalledTimes(1);
    expect(useCloudWorkflowStore.getState().pendingSave).not.toBeNull();

    deferredFirst.resolve(savedWorkflow());
    await Promise.all([firstSave, repeated]);

    expect(update).toHaveBeenCalledTimes(1);
    expect(useCloudWorkflowStore.getState().pendingSave).toBeNull();
  });

  it.each([
    { selected: true },
    { measured: { width: 400, height: 200 }, width: 400, height: 200 },
    {
      data: {
        status: 'running',
        progress: 50,
        error: 'transient',
        jobId: 'job-1',
      },
    },
  ])(
    'does not save transient node changes during a request: %j',
    async (transient) => {
      useWorkflowStore.setState({
        nodes: oneNode as never,
        workflowId: 'wf-1',
      });
      useCloudWorkflowStore.setState({ workflowId: 'wf-1' });
      const { service, update } = createService();
      const pending = createDeferred<CloudWorkflowData>();
      update.mockReturnValueOnce(pending.promise);
      update.mockResolvedValue({ id: 'wf-1', inputVariables: [] });
      const saving = useCloudWorkflowStore.getState().saveToCloud(service);
      useWorkflowStore.setState({
        nodes: [{ ...oneNode[0], ...transient }] as never,
      });
      pending.resolve(savedWorkflow());
      await saving;
      expect(update).toHaveBeenCalledTimes(1);
      expect(useWorkflowStore.getState().isDirty).toBe(false);
    },
  );

  it('strips transient state while preserving real edits in a trailing save', async () => {
    useWorkflowStore.setState({ nodes: oneNode as never, workflowId: 'wf-1' });
    useCloudWorkflowStore.setState({ workflowId: 'wf-1' });
    const { service, update } = createService();
    const pending = createDeferred<CloudWorkflowData>();
    update.mockReturnValueOnce(pending.promise);
    update.mockResolvedValue({ id: 'wf-1', inputVariables: [] });
    const saving = useCloudWorkflowStore.getState().saveToCloud(service);
    useWorkflowStore.setState({
      nodes: [
        {
          ...oneNode[0],
          selected: true,
          measured: { width: 400 },
          data: {
            prompt: 'edited',
            status: 'running',
            progress: 50,
            error: 'transient',
            jobId: 'job-1',
          },
        },
      ] as never,
    });
    pending.resolve(savedWorkflow());
    await saving;
    expect(update).toHaveBeenCalledTimes(2);
    expect(update.mock.calls[1][1].nodes).toEqual([
      {
        id: 'n1',
        position: { x: 0, y: 0 },
        type: 'workflowInput',
        data: {
          config: {
            defaultValue: 'edited',
            inputName: 'n1',
            inputType: 'text',
            required: false,
          },
          label: 'text input',
        },
      },
    ]);
  });

  it('ignores edge selection but saves concurrent edge style and input defaults', async () => {
    useWorkflowStore.setState({
      nodes: oneNode as never,
      edges: [{ id: 'e1', source: 'n1', target: 'n2' }] as never,
      workflowId: 'wf-1',
    });
    useCloudWorkflowStore.setState({ workflowId: 'wf-1' });
    const { service, update } = createService();
    const pending = createDeferred<CloudWorkflowData>();
    update.mockReturnValueOnce(pending.promise);
    update.mockResolvedValue({
      id: 'wf-1',
      inputVariables: [
        { key: 'prompt', label: 'Prompt', type: 'text', defaultValue: 'new' },
      ],
    });
    const saving = useCloudWorkflowStore.getState().saveToCloud(service);
    useWorkflowStore.setState({
      edgeStyle: 'straight',
      edges: [
        { id: 'e1', source: 'n1', target: 'n2', selected: true },
      ] as never,
    });
    useCloudWorkflowStore.setState({
      inputVariables: [
        { key: 'prompt', label: 'Prompt', type: 'text', defaultValue: 'new' },
      ],
    });
    pending.resolve(savedWorkflow());
    await saving;
    expect(update).toHaveBeenCalledTimes(2);
    expect(update.mock.calls[1][1]).toMatchObject({
      edgeStyle: 'straight',
      edges: [{ id: 'e1', source: 'n1', target: 'n2' }],
      inputVariables: [{ key: 'prompt', defaultValue: 'new' }],
    });
    expect(update.mock.calls[1][1].edges[0]).not.toHaveProperty('selected');
    expect(
      useCloudWorkflowStore.getState().inputVariables[0].defaultValue,
    ).toBe('new');
  });

  it('drops the queued-save flag and stays unsaved when a save fails', async () => {
    useWorkflowStore.setState({ nodes: oneNode as never, workflowId: 'wf-1' });
    useCloudWorkflowStore.setState({ workflowId: 'wf-1' });
    const { service, update } = createService();
    update.mockRejectedValue(new Error('network error'));

    await expect(
      useCloudWorkflowStore.getState().saveToCloud(service),
    ).rejects.toThrow('network error');

    expect(useCloudWorkflowStore.getState().pendingSave).toBeNull();
    expect(useCloudWorkflowStore.getState().cloudError).toBe('network error');
    expect(logger.error).not.toHaveBeenCalled();
    expect(useWorkflowStore.getState().isDirty).toBe(true);
  });

  it('does not report an edit made during the request as saved, and persists it via a trailing save', async () => {
    useWorkflowStore.setState({ nodes: oneNode as never, workflowId: 'wf-1' });
    useCloudWorkflowStore.setState({ workflowId: 'wf-1' });
    const { service, update } = createService();

    const deferredFirst = createDeferred<CloudWorkflowData>();
    update.mockImplementationOnce(() => deferredFirst.promise);
    update.mockResolvedValueOnce({
      id: 'wf-1',
      inputVariables: [],
      label: 'Sfsfsd',
    });

    const firstSave = useCloudWorkflowStore.getState().saveToCloud(service);

    // An edit lands while the first request is still in flight — a new
    // array reference, exactly like a real node mutation would produce.
    const editedNodes = [
      ...oneNode,
      { data: {}, id: 'n2', position: { x: 100, y: 0 }, type: 'prompt' },
    ];
    useWorkflowStore.setState({ nodes: editedNodes as never });

    deferredFirst.resolve(savedWorkflow());
    await firstSave;

    // The first request's payload predates the edit, so the canvas must
    // not be reported as saved — a trailing save with the new nodes runs
    // automatically instead of silently dropping the edit.
    expect(update).toHaveBeenCalledTimes(2);
    expect(update).toHaveBeenLastCalledWith(
      'wf-1',
      expect.objectContaining({
        nodes: expect.arrayContaining([expect.objectContaining({ id: 'n2' })]),
      }),
    );
    expect(useWorkflowStore.getState().isDirty).toBe(false);
    expect(useCloudWorkflowStore.getState().pendingSave).toBeNull();
  });
});

describe('useCloudWorkflowStore.scheduleAutoSave', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useWorkflowStore.setState({
      edgeStyle: 'default',
      edges: [],
      groups: [],
      isDirty: true,
      isSaving: false,
      nodes: oneNode as never,
      workflowId: 'wf-1',
      workflowName: 'Sfsfsd',
    });
    useCloudWorkflowStore.setState({
      autoSaveTimeoutId: null,
      cloudError: null,
      pendingSave: null,
      inputVariables: [],
      lifecycle: WorkflowLifecycle.DRAFT,
      pendingBrandId: 'brand-shipshit',
      pendingCreateMetadata: null,
      pendingTemplateId: null,
      workflowId: 'wf-1',
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('leaves a trailing edit to the active save without starting another timer', () => {
    useCloudWorkflowStore.setState({ pendingSave: Promise.resolve() });
    const { service } = createService();

    useCloudWorkflowStore.getState().scheduleAutoSave(service, vi.fn());

    expect(useCloudWorkflowStore.getState().pendingSave).not.toBeNull();
    // No debounce timer should be scheduled while a save is already running.
    expect(useCloudWorkflowStore.getState().autoSaveTimeoutId).toBeNull();
  });
  it('hands an autosave failure to its UI error callback once', async () => {
    const error = new Error('Autosave failed');
    const { service, update } = createService();
    update.mockRejectedValue(error);
    const onError = vi.fn();
    useCloudWorkflowStore.getState().scheduleAutoSave(service, onError);
    await vi.advanceTimersByTimeAsync(2000);
    expect(onError).toHaveBeenCalledExactlyOnceWith(error);
    expect(logger.error).not.toHaveBeenCalled();
    expect(useCloudWorkflowStore.getState().cloudError).toBe('Autosave failed');
  });
});

function workflowData(id: string, label: string): CloudWorkflowData {
  return { ...savedWorkflow(), id, label };
}

describe('useCloudWorkflowStore editor session', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useWorkflowStore.setState({
      edgeStyle: 'default',
      edges: [],
      groups: [],
      isDirty: false,
      isSaving: false,
      nodes: [],
      workflowId: null,
      workflowName: '',
    });
    useCloudWorkflowStore.setState({
      cloudError: null,
      pendingSave: null,
      inputVariables: [],
      lifecycle: WorkflowLifecycle.DRAFT,
      pendingBrandId: null,
      pendingCreateMetadata: null,
      pendingTemplateId: null,
      workflowId: null,
    });
  });

  it('keeps the newest load when an older, slower load resolves last', async () => {
    const { service, get } = createService();
    const slowA = createDeferred<CloudWorkflowData>();
    get.mockImplementation((id: string) =>
      id === 'wf-a'
        ? slowA.promise
        : Promise.resolve(workflowData('wf-b', 'Workflow B')),
    );

    const loadA = useCloudWorkflowStore
      .getState()
      .loadFromCloud('wf-a', service);
    await useCloudWorkflowStore.getState().loadFromCloud('wf-b', service);
    slowA.resolve(workflowData('wf-a', 'Workflow A'));
    await loadA;

    expect(useWorkflowStore.getState().workflowId).toBe('wf-b');
    expect(useWorkflowStore.getState().workflowName).toBe('Workflow B');
    expect(useCloudWorkflowStore.getState().workflowId).toBe('wf-b');
    expect(useCloudWorkflowStore.getState().isCloudLoading).toBe(false);
  });

  it('does not report an aborted load as an error', async () => {
    const { service, get } = createService();
    const controller = new AbortController();
    get.mockImplementation(async () => {
      controller.abort();
      throw Object.assign(new Error('canceled'), { isCancelled: true });
    });

    await useCloudWorkflowStore
      .getState()
      .loadFromCloud('wf-a', service, controller.signal);

    expect(useCloudWorkflowStore.getState().cloudError).toBeNull();
    expect(useCloudWorkflowStore.getState().isCloudLoading).toBe(false);
  });

  it('drops a create that resolves after the editor moved to another workflow', async () => {
    useWorkflowStore.setState({ nodes: oneNode as never, isDirty: true });
    useCloudWorkflowStore.setState({ pendingBrandId: 'brand-1' });
    const { service, create, update, get } = createService();
    const pendingCreate = createDeferred<CloudWorkflowData>();
    create.mockReturnValue(pendingCreate.promise);
    get.mockResolvedValue(workflowData('wf-b', 'Workflow B'));

    const save = useCloudWorkflowStore.getState().saveToCloud(service);
    useCloudWorkflowStore.getState().resetCloudState();
    await useCloudWorkflowStore.getState().loadFromCloud('wf-b', service);
    pendingCreate.resolve(workflowData('wf-n', 'Created'));
    await expect(save).rejects.toMatchObject({ name: 'AbortError' });

    expect(useWorkflowStore.getState().workflowId).toBe('wf-b');
    expect(useCloudWorkflowStore.getState().workflowId).toBe('wf-b');
    expect(useWorkflowStore.getState().workflowName).toBe('Workflow B');
    expect(useWorkflowStore.getState().isSaving).toBe(false);
    expect(update).not.toHaveBeenCalled();
  });

  it('does not auto-save a stale load over a newer graph during a trailing save', async () => {
    const staleNodes = [oneNode[0]];
    const newerNodes = [
      ...oneNode,
      { data: {}, id: 'n2', position: { x: 1, y: 1 }, type: 'prompt' },
    ];
    useWorkflowStore.setState({
      isDirty: true,
      nodes: newerNodes as never,
      workflowId: 'wf-1',
    });
    useCloudWorkflowStore.setState({ workflowId: 'wf-1' });
    const { service, update, get } = createService();
    const pendingPut = createDeferred<CloudWorkflowData>();
    update.mockReturnValue(pendingPut.promise);
    get.mockResolvedValue({
      ...savedWorkflow(),
      nodes: staleNodes as never,
    });

    const save = useCloudWorkflowStore.getState().saveToCloud(service);
    await useCloudWorkflowStore.getState().loadFromCloud('wf-1', service);
    pendingPut.resolve(savedWorkflow());
    await expect(save).rejects.toMatchObject({ name: 'AbortError' });

    expect(update).toHaveBeenCalledTimes(1);
    expect(useWorkflowStore.getState().isDirty).toBe(false);
    expect(useWorkflowStore.getState().isSaving).toBe(false);
  });
});
