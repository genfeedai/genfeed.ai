import { createMockLogger } from '@libs/logger/logger.mock';
import type { ClientService } from '@mcp/services/client.service';
import { ToolRegistryService } from '@mcp/services/tool-registry.service';

const BRANDS = [
  { id: 'brand-1', label: 'Acme' },
  { id: 'brand-2', label: 'Beta' },
];

function build(brands: { id: string; label: string }[]) {
  const executeAgentTool = vi.fn(async (name: string, _args?: unknown) => ({
    creditsUsed: 0,
    data: name === 'get_brands' ? { brands } : { id: 'source-1' },
    success: true,
  }));
  const client = {
    executeAgentTool,
    isApprovalRequired: vi.fn().mockResolvedValue(false),
  };
  return {
    executeAgentTool,
    registry: new ToolRegistryService(
      client as unknown as ClientService,
      createMockLogger(),
      'user',
    ),
  };
}

const NOTE = { kind: 'TEXT', text: 'A private note', title: 'Note' };

/** #15038: Knowledge never picks a brand for a caller that has several. */
describe('Knowledge actions brand', () => {
  it.each([
    ['manage_knowledge', 'capture', NOTE],
    ['manage_knowledge', 'assign_purpose', { isVisible: false, sourceId: 's' }],
    ['manage_knowledge', 'archive', { sourceId: 's' }],
    ['manage_knowledge', 'retry', { sourceId: 's' }],
    ['get_knowledge', 'search', { query: 'price' }],
    ['get_knowledge', 'sources', {}],
    ['get_knowledge', 'read', { sourceId: 's' }],
    ['get_knowledge', 'coverage', {}],
  ])(
    'refuses %s(%s) without a brand and lists the brands',
    async (name, action, input) => {
      const { executeAgentTool, registry } = build(BRANDS);

      const result = await registry.handleToolCall({
        arguments: { action, input },
        name,
      });

      expect(JSON.stringify(result)).toContain('brand-2');
      expect(executeAgentTool.mock.calls.map(([tool]) => tool)).toEqual([
        'get_brands',
      ]);
    },
  );

  it('saves to the named brand, and fills in the only one', async () => {
    const several = build(BRANDS);
    await several.registry.handleToolCall({
      arguments: { action: 'capture', input: { ...NOTE, brandId: 'brand-2' } },
      name: 'manage_knowledge',
    });
    expect(several.executeAgentTool).toHaveBeenCalledWith(
      'capture_knowledge',
      { ...NOTE, brandId: 'brand-2' },
      undefined,
    );

    const single = build(BRANDS.slice(0, 1));
    await single.registry.handleToolCall({
      arguments: { action: 'capture', input: NOTE },
      name: 'manage_knowledge',
    });
    expect(single.executeAgentTool).toHaveBeenCalledWith(
      'capture_knowledge',
      { ...NOTE, brandId: 'brand-1' },
      undefined,
    );
  });
});
