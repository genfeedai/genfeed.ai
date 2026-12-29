import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type ApiRequest, reply, resource, serveApi } from '../support/fake-api';
import { runGf, saveProfile } from '../support/run-gf';

interface StoredRun {
  id: string;
  inputValues?: unknown;
  status: string;
  trigger?: string;
  workflowId: string;
}

describe('gf workflow', () => {
  let requests: ApiRequest[];
  let runs: StoredRun[];
  let workflows: { id: string; key: string; label: string }[];

  beforeEach(async () => {
    workflows = Array.from({ length: 30 }, (_, index) => ({
      id: `workflow-${index + 1}`,
      key: `content-${index + 1}`,
      label: `Content ${index + 1}`,
    }));
    runs = [
      { id: 'run-1', status: 'COMPLETED', workflowId: 'workflow-1' },
      { id: 'run-2', status: 'RUNNING', workflowId: 'workflow-1' },
    ];
    await saveProfile({});
    ({ requests } = serveApi(({ body, method, path, query }) => {
      const limit = Number(query.limit);
      if (path === '/workflows') {
        return reply({ data: workflows.slice(0, limit).map((row) => resource('workflow', row)) });
      }
      const workflow = workflows.find((row) => path === `/workflows/${row.id}`);
      if (workflow) return reply({ data: resource('workflow', workflow) });
      if (path !== '/workflow-executions') return undefined;
      if (method === 'POST') {
        const run = { ...(body as StoredRun), id: 'run-new', status: 'PENDING' };
        runs.push(run);
        return reply({ data: resource('workflow-execution', run) });
      }
      const found = runs.filter((run) => !query.status || run.status === query.status);
      return reply({ data: found.map((run) => resource('workflow-execution', run)) });
    }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it.each(['[]', 'null', '"text"', '42', '{bad'])(
    'starts nothing when --inputs is %s',
    async (inputs) => {
      const run = await runGf('workflow', 'run', 'workflow-1', '--inputs', inputs);

      expect(run).toMatchObject({ exitCode: 1, stdout: '' });
      expect(run.stderr).toContain('--inputs must be a JSON object');
      expect(runs).toHaveLength(2);
    }
  );

  it('starts the workflow with the inputs typed', async () => {
    const inputs = '{"topic":"launch"}';
    const run = await runGf('workflow', 'run', 'workflow-1', '--inputs', inputs, '--json');

    expect(runs.at(-1)).toEqual({
      id: 'run-new',
      inputValues: { topic: 'launch' },
      status: 'PENDING',
      trigger: 'manual',
      workflowId: 'workflow-1',
    });
    expect(JSON.parse(run.stdout)).toEqual({ executionId: 'run-new', workflowId: 'workflow-1' });
  });

  it('finds the workflow by its key', async () => {
    await runGf('workflow', 'run', 'content-2');

    expect(runs.at(-1)).toMatchObject({ workflowId: 'workflow-2' });
  });

  it('accepts a trigger in any case and refuses an unknown one', async () => {
    await runGf('workflow', 'run', 'workflow-1', '--trigger', 'MANUAL');
    const refused = await runGf('workflow', 'run', 'workflow-1', '--trigger', 'typo');

    expect(refused.exitCode).toBe(1);
    expect(refused.stderr).toContain('Unknown workflow trigger "typo"');
    expect(runs.slice(2).map((run) => run.trigger)).toEqual(['manual']);
  });

  it('lists as many workflows as asked, 20 by default', async () => {
    const listed = async (...args: string[]) =>
      JSON.parse((await runGf('workflow', 'list', '--json', ...args)).stdout);

    expect(await listed()).toHaveLength(20);
    expect(await listed('--limit', '25')).toEqual(workflows.slice(0, 25));
  });

  it('prints an empty JSON list, or a sentence, when there are no workflows', async () => {
    workflows = [];

    expect(JSON.parse((await runGf('workflow', 'list', '--json')).stdout)).toEqual([]);
    expect((await runGf('workflow', 'list')).stdout).toBe('No workflows found.\n');
  });

  it('refuses a limit that is not a number before asking the API', async () => {
    const run = await runGf('workflow', 'list', '--limit', 'abc', '--json');

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain('Invalid positive integer "abc"');
    expect(requests).toEqual([]);
  });

  it('filters runs by status in any case', async () => {
    const run = await runGf('workflow', 'runs', '--status', 'completed', '--json');

    expect(JSON.parse(run.stdout).map((row: StoredRun) => row.id)).toEqual(['run-1']);
  });

  it('says so when no run matches', async () => {
    const run = await runGf('workflow', 'runs', '--status', 'failed');

    expect(run.stdout).toBe('No workflow runs found.\n');
  });

  it('shows the name and key of one workflow', async () => {
    const { stdout } = await runGf('workflow', 'show', 'workflow-2');

    expect(stdout).toMatch(/ID.*workflow-2/);
    expect(stdout).toMatch(/Label.*Content 2/);
    expect(stdout).toMatch(/Key.*content-2/);
  });
});
