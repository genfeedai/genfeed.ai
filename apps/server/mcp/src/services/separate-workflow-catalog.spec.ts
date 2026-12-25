import { SeparateWorkflowCatalog } from '@mcp/services/separate-workflow-catalog';
import type { WorkflowTemplate } from '@mcp/shared/interfaces/workflow.interface';

const template = (id: string): WorkflowTemplate => ({
  category: 'general',
  description: 'Makes one',
  effect: 'internal',
  estimate: { credits: 12, status: 'quoted', unpricedNodeIds: [] },
  id,
  inputs: [],
  isDestructive: false,
  isOpenWorld: true,
  name: id,
  outputs: [],
  variations: 1,
});

describe('SeparateWorkflowCatalog', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps nothing that belongs to the organization that asked', async () => {
    const [workflow] = await new SeparateWorkflowCatalog().read(async () => [
      template('one'),
    ]);
    expect(workflow).not.toHaveProperty('estimate');
  });

  it('lists a workflow added to the catalog without a release', async () => {
    const catalog = new SeparateWorkflowCatalog();
    await catalog.read(async () => [template('one')]);
    vi.advanceTimersByTime(61_000);
    const ids = (
      await catalog.read(async () => [template('one'), template('two')])
    ).map(({ id }) => id);
    expect(ids).toEqual(['one', 'two']);
  });

  it('answers a failed read with the last catalog', async () => {
    const catalog = new SeparateWorkflowCatalog();
    await catalog.read(async () => [template('one')]);
    vi.advanceTimersByTime(61_000);
    await expect(
      catalog.read(() => Promise.reject(new Error('down'))),
    ).resolves.toHaveLength(1);
  });

  it('fails instead of listing no workflows when it never read any', async () => {
    await expect(
      new SeparateWorkflowCatalog().read(() =>
        Promise.reject(new Error('down')),
      ),
    ).rejects.toThrow('down');
  });
});
