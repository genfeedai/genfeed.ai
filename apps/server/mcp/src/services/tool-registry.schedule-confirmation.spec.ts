import { createMockLogger } from '@libs/logger/logger.mock';
import type { ClientService } from '@mcp/services/client.service';
import { ToolRegistryService } from '@mcp/services/tool-registry.service';

const WHEN = '2030-01-15T10:00:00.000Z';
const target = { credentialId: 'cred-1', platform: 'linkedin' };
const post = {
  baseContent: 'Post copy',
  brandId: 'brand-1',
  targets: [target],
  timezone: 'UTC',
  title: 'A post',
};

/** An API that records every write a scheduling call could make. */
function build() {
  const writes: string[] = [];
  const write = (name: string) => async () => {
    writes.push(name);
    return { id: 'release-1', status: 'scheduled' };
  };
  const client = {
    controlScheduledRelease: write('control'),
    createScheduledRelease: write('create'),
    executeAgentTool: write('agent-tool'),
    getScheduledRelease: async () => ({ id: 'release-1', status: 'draft' }),
    isApprovalRequired: async () => false,
    listBrands: async () => [{ id: 'brand-1', label: 'Acme' }],
    readPublishApproval: async () => ({ isApprovalRequired: false }),
    runConfirmed: (work: () => Promise<unknown>) => work(),
    scheduler: {
      cancelPostFollowUp: write('follow-up'),
      createScheduledReleaseBatch: write('create-batch'),
      planPostFollowUp: write('follow-up'),
      previewReleasePolicyHolds: async () => [],
      previewScheduledReleaseBatch: async () => [],
      releaseSpacing: async () => [],
      validateScheduledRelease: async () => null,
      validateScheduledReleaseBatch: async () => [],
    },
    updateScheduledRelease: write('update'),
  };
  const registry = new ToolRegistryService(
    client as unknown as ClientService,
    createMockLogger(),
    'admin',
    undefined,
    'standard',
  );
  return { registry, writes };
}

const scheduled = { ...post, scheduledDate: WHEN, status: 'scheduled' };

describe('scheduling needs a yes on the first call (#14409)', () => {
  it.each([
    ['a scheduled release', 'create', { release: scheduled }],
    [
      'a date with no status',
      'create',
      { release: { ...post, scheduledDate: WHEN } },
    ],
    [
      'a status with no date',
      'create',
      { release: { ...post, status: 'scheduled' } },
    ],
    [
      'a date on the channel only',
      'create',
      {
        release: { ...post, targets: [{ ...target, scheduledDate: WHEN }] },
      },
    ],
    ['a batch', 'create', { releases: [scheduled] }],
    ['confirmed as text', 'create', { confirmed: 'true', release: scheduled }],
    ['confirmed false', 'create', { confirmed: false, release: scheduled }],
    [
      'an update',
      'update',
      { changes: { scheduledDate: WHEN }, releaseId: 'release-1' },
    ],
  ])('schedules nothing for %s', async (_label, action, input) => {
    const { registry, writes } = build();

    const result = await registry.handleToolCall({
      arguments: { action, input },
      name: 'schedule_release',
    });

    expect(writes).toEqual([]);
    expect(result).toMatchObject({
      structuredContent: { code: expect.any(String) },
    });
  });

  it.each([
    { action: 'publish-now' },
    { action: 'resume' },
    { action: 'reopen', scheduledDate: WHEN },
  ])('changes nothing for control_release $action', async (input) => {
    const { registry, writes } = build();

    await registry.handleToolCall({
      arguments: {
        action: input.action,
        input: { ...input, releaseId: 'release-1' },
      },
      name: 'control_release',
    });

    expect(writes).toEqual([]);
  });

  it('schedules once the person said yes', async () => {
    const { registry, writes } = build();

    await registry.handleToolCall({
      arguments: {
        action: 'create',
        input: { confirmed: true, release: scheduled },
      },
      name: 'schedule_release',
    });

    expect(writes).toEqual(['create']);
  });
});
