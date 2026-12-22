import { describe, expect, it, vi } from 'vitest';
import {
  BotWorkflowExecutionClient,
  type BotWorkflowHttpAdapter,
} from './bot-workflow-execution-client';

const URL = 'http://api.test/v1/internal/orgs/org-1/workflow-executions';
const AUTH = { Authorization: 'Bearer secret' };

function createHttp() {
  return { get: vi.fn(), patch: vi.fn(), post: vi.fn() };
}

function createClient(
  http: ReturnType<typeof createHttp>,
  options?: { apiKey?: string; pollTimeoutMs?: number },
): BotWorkflowExecutionClient {
  return new BotWorkflowExecutionClient({
    apiKey: options?.apiKey,
    apiUrl: 'http://api.test',
    http: http as unknown as BotWorkflowHttpAdapter,
    pollIntervalMs: 1,
    pollTimeoutMs: options?.pollTimeoutMs ?? 1000,
  });
}

function snapshot(status: string) {
  return { executionId: 'exec-1', nodeResults: [], status };
}

describe('BotWorkflowExecutionClient', () => {
  it('posts the inputs and returns the execution id', async () => {
    const http = createHttp();
    http.post.mockResolvedValue({ executionId: 'exec-1', nodeResults: [] });

    await expect(
      createClient(http, { apiKey: 'secret' }).create(
        'org-1',
        'wf-1',
        { prompt: 'hello' },
        { imageModel: 'flux-pro' },
      ),
    ).resolves.toBe('exec-1');
    expect(http.post).toHaveBeenCalledWith(
      URL,
      {
        inputValues: { prompt: 'hello' },
        metadata: { imageModel: 'flux-pro' },
        workflowId: 'wf-1',
      },
      AUTH,
    );
  });

  it('sends no authorization header without an api key', async () => {
    const http = createHttp();
    http.post.mockResolvedValue({ executionId: 'exec-1', nodeResults: [] });

    await createClient(http).create('org-1', 'wf-1', {});

    expect(http.post).toHaveBeenCalledWith(URL, expect.any(Object), undefined);
  });

  it('throws when the response has no execution id', async () => {
    const http = createHttp();
    http.post.mockResolvedValue({ nodeResults: [] });

    await expect(
      createClient(http).create('org-1', 'wf-1', {}),
    ).rejects.toThrow('Workflow execution did not return an execution id');
  });

  it('fetches and normalizes an execution', async () => {
    const http = createHttp();
    http.get.mockResolvedValue({ ...snapshot('running'), progress: 40 });

    await expect(
      createClient(http, { apiKey: 'secret' }).get('org-1', 'exec-1'),
    ).resolves.toEqual({
      error: undefined,
      executionId: 'exec-1',
      nodeResults: [],
      progress: 40,
      status: 'running',
    });
    expect(http.get).toHaveBeenCalledWith(`${URL}/exec-1`, AUTH);
  });

  it('cancels an execution', async () => {
    const http = createHttp();

    await createClient(http, { apiKey: 'secret' }).cancel('org-1', 'exec-1');

    expect(http.patch).toHaveBeenCalledWith(
      `${URL}/exec-1`,
      { status: 'cancelled' },
      AUTH,
    );
  });

  it('polls until the execution reaches a terminal status', async () => {
    const http = createHttp();
    http.get
      .mockResolvedValueOnce(snapshot('running'))
      .mockResolvedValueOnce(snapshot('failed'));

    await expect(
      createClient(http).waitForTerminal('org-1', 'exec-1'),
    ).resolves.toMatchObject({ status: 'failed' });
  });

  it('throws when polling exceeds the timeout', async () => {
    const http = createHttp();

    await expect(
      createClient(http, { pollTimeoutMs: 0 }).waitForTerminal(
        'org-1',
        'exec-1',
      ),
    ).rejects.toThrow('Workflow execution polling timed out');
    expect(http.get).not.toHaveBeenCalled();
  });
});
