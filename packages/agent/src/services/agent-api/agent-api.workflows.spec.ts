import {
  mockFetch,
  mockJsonApiResource,
  mockOk,
} from '@agent-tests/json-api-fetch.mock';
import {
  createManualReviewTurboRun,
  decideTurboRunItem,
  getTurboRun,
  getWorkflowInterface,
  triggerWorkflow,
} from '@genfeedai/agent/services/agent-api/agent-api.workflows';
import { AgentBaseApiService } from '@genfeedai/agent/services/agent-base-api.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

function makeApi(): AgentBaseApiService {
  return new AgentBaseApiService({
    baseUrl: 'http://api.test',
    getToken: vi.fn().mockResolvedValue('test-token'),
  });
}

describe('agent-api.workflows', () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it('getWorkflowInterface unwraps a data payload', async () => {
    mockOk({
      data: {
        inputs: { topic: { label: 'Topic', type: 'string' } },
        outputs: {},
      },
    });

    const result = await getWorkflowInterface(makeApi(), 'wf-1');

    expect(result.inputs.topic).toMatchObject({ label: 'Topic' });
    expect(mockFetch).toHaveBeenCalledWith(
      'http://api.test/workflows/wf-1/interface',
      expect.any(Object),
    );
  });

  it('getWorkflowInterface falls back to bare inputs/outputs', async () => {
    mockOk({ inputs: { title: { type: 'string' } } });

    const result = await getWorkflowInterface(makeApi(), 'wf-1');

    expect(result).toEqual({
      inputs: { title: { type: 'string' } },
      outputs: {},
    });
  });

  it('getWorkflowInterface defaults to empty schemas', async () => {
    mockOk({});

    const result = await getWorkflowInterface(makeApi(), 'wf-1');

    expect(result).toEqual({ inputs: {}, outputs: {} });
  });

  it('triggerWorkflow posts input values and scope', async () => {
    mockOk({ id: 'exec-1', status: 'queued' });

    const result = await triggerWorkflow(
      makeApi(),
      'wf-1',
      { topic: 'launch' },
      undefined,
      { expectedContextVersion: 3, threadId: 'thread-1' },
    );

    expect(result).toEqual({ id: 'exec-1', status: 'queued' });
    const call = mockFetch.mock.calls.at(-1);
    expect(call?.[0]).toBe('http://api.test/workflow-executions');
    expect(JSON.parse((call?.[1]?.body as string) ?? '{}')).toMatchObject({
      expectedContextVersion: 3,
      inputValues: { topic: 'launch' },
      threadId: 'thread-1',
      workflowId: 'wf-1',
    });
  });

  it('triggerWorkflow defaults inputValues to an empty object', async () => {
    mockOk({ id: 'exec-1', status: 'queued' });

    await triggerWorkflow(makeApi(), 'wf-1');

    const call = mockFetch.mock.calls.at(-1);
    expect(JSON.parse((call?.[1]?.body as string) ?? '{}')).toEqual({
      inputValues: {},
      workflowId: 'wf-1',
    });
  });

  it('createManualReviewTurboRun posts the payload', async () => {
    mockOk({ id: 'batch-1', items: [{ id: 'item-1', postId: 'post-1' }] });

    const result = await createManualReviewTurboRun(makeApi(), {
      items: [],
      name: 'Review batch',
    } as never);

    expect(result.id).toBe('batch-1');
    expect(mockFetch).toHaveBeenCalledWith(
      'http://api.test/turbo-runs/manual-review',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('getTurboRun reads one run with its items', async () => {
    mockJsonApiResource(
      {
        completedCount: 1,
        id: 'run-1',
        items: [{ caption: 'Hello', id: 'item-1', platform: 'twitter' }],
        status: 'PROCESSING',
        totalCount: 2,
      },
      'turbo-run',
    );

    const result = await getTurboRun(makeApi(), 'run-1');

    expect(result).toMatchObject({
      completedCount: 1,
      id: 'run-1',
      items: [{ caption: 'Hello', id: 'item-1' }],
      status: 'PROCESSING',
    });
    expect(mockFetch).toHaveBeenCalledWith(
      'http://api.test/turbo-runs/run-1',
      expect.any(Object),
    );
  });

  it('decideTurboRunItem posts the decision for that one draft', async () => {
    mockJsonApiResource({ id: 'run-1', items: [] }, 'turbo-run');

    await decideTurboRunItem(makeApi(), 'run-1', 'item-1', {
      action: 'reject',
      rejectionReason: 'weak_idea',
    });

    const [url, request] = mockFetch.mock.calls[0];
    expect(url).toBe('http://api.test/turbo-runs/run-1/items/action');
    expect(request.method).toBe('POST');
    expect(JSON.parse(request.body)).toEqual({
      action: 'reject',
      itemIds: ['item-1'],
      rejectionReason: 'weak_idea',
    });
  });
});
