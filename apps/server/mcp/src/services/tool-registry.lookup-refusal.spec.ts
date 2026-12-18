import { ALL_TOOLS } from '@genfeedai/actions';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { ClientService } from '@mcp/services/client.service';
import { createEndpointRegistries } from '@mcp/services/tool-registry.endpoints.testing';

const IMAGE_PRESET = {
  category: 'image',
  description: 'Wide banner',
  key: 'studio-banner',
  label: 'Studio banner',
};

function setup(listPresets: () => Promise<unknown[]>) {
  const logger = createMockLogger();
  const registry = createEndpointRegistries(
    { listPresets } as unknown as ClientService,
    logger,
    'user',
  );
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    JSON.stringify(await registry.handleToolCall({ arguments: args, name }));
  return { call, logger };
}

describe('lookup misses are refusals, not server faults (#13557)', () => {
  it('refuses a tool that does not exist and says how to find one', async () => {
    const { call, logger } = setup(async () => []);

    const reply = await call('get_video_projects');

    expect(reply).toContain('"isError":true');
    expect(reply).toContain('validation_failed');
    expect(reply).toContain('Call find_tools');
    expect(logger.warn).toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('answers a hidden tool exactly like one that does not exist', async () => {
    const hidden = ALL_TOOLS.find((tool) => !tool.surfaces.mcp);
    if (!hidden) throw new Error('The catalog has no tool hidden from MCP.');
    const { call } = setup(async () => []);

    const hiddenReply = await call(hidden.name);
    const missingReply = await call('no_such_tool');

    expect(hiddenReply.replaceAll(hidden.name, 'no_such_tool')).toBe(
      missingReply,
    );
  });

  it('refuses a preset key that does not exist and says how to list keys', async () => {
    const { call, logger } = setup(async () => [IMAGE_PRESET]);

    const reply = await call('get_preset', { key: 'nope' });

    expect(reply).toContain('"isError":true');
    expect(reply).toContain('validation_failed');
    expect(reply).toContain('get_generation_catalog(action=presets)');
    expect(logger.warn).toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('refuses slots on a preset that takes none', async () => {
    const { call, logger } = setup(async () => [IMAGE_PRESET]);

    const reply = await call('get_preset', { key: 'studio-banner', slots: {} });

    expect(reply).toContain('validation_failed');
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('still reports a fault when the presets fail to load', async () => {
    const { call, logger } = setup(async () => {
      throw new Error('connection reset');
    });

    const reply = await call('get_preset', { key: 'studio-banner' });

    expect(reply).toContain('"isError":true');
    expect(logger.error).toHaveBeenCalled();
  });

  it('still reports a fault when the stored preset is corrupt', async () => {
    const { call, logger } = setup(async () => [
      { ...IMAGE_PRESET, cinematicShort: { shots: 'broken' } },
    ]);

    await call('get_preset', { key: 'studio-banner' });

    expect(logger.error).toHaveBeenCalled();
  });
});
