import type { LoggerService } from '@libs/logger/logger.service';
import type { ClientService } from '@mcp/services/client.service';
import { withMergedToolCalls } from '@mcp/services/tool-registry.endpoints.testing';
import { ToolRegistryService } from '@mcp/services/tool-registry.service';

/**
 * Newsletter actions (#10007): a draft saves at once in the named brand, while
 * a send only ever queues an approval, whatever the approval settings say.
 */
const TWO_BRANDS = [
  { id: 'brand-1', label: 'Acme' },
  { id: 'brand-2', label: 'Beta' },
];

function build(brands: { id: string; label: string }[] = TWO_BRANDS) {
  const client = {
    createApproval: vi.fn().mockResolvedValue({
      id: 'apr-1',
      status: 'PENDING',
      toolName: 'send_newsletter',
    }),
    executeAgentTool: vi.fn((name: string, _args?: unknown) =>
      Promise.resolve(
        name === 'get_brands'
          ? { data: { brands }, success: true }
          : { creditsUsed: 0, data: {}, success: true },
      ),
    ),
    // Both "Require approval for MCP requests" switches are off.
    isApprovalRequired: vi.fn().mockResolvedValue(false),
  };
  const logger = { debug: vi.fn(), error: vi.fn(), warn: vi.fn() };
  const registry = withMergedToolCalls(
    new ToolRegistryService(
      client as unknown as ClientService,
      logger as unknown as LoggerService,
      'user',
    ),
  );
  return { client, registry };
}

/** The newsletter calls that reached the API, after the brand lookup. */
function newsletterCalls(client: ReturnType<typeof build>['client']) {
  return client.executeAgentTool.mock.calls
    .filter(([name]) => name !== 'get_brands')
    .map(([name, args]) => [name, args]);
}

const DRAFT = { label: 'Launch week', topic: 'Launch' };
const SEND = {
  brandId: 'brand-2',
  expectedUpdatedAt: '2026-12-01T09:00:00.000Z',
  newsletterId: 'issue-1',
  title: 'Launch week',
};

describe('newsletter actions', () => {
  it('saves a draft in the brand the caller names, without an approval', async () => {
    const { client, registry } = build();

    await registry.handleToolCall({
      arguments: {
        action: 'newsletter',
        input: { ...DRAFT, brandId: 'brand-2' },
      },
      name: 'save_post',
    });

    expect(newsletterCalls(client)).toEqual([
      ['create_newsletter_draft', { ...DRAFT, brandId: 'brand-2' }],
    ]);
    expect(client.createApproval).not.toHaveBeenCalled();
  });

  it.each([
    ['save_post', 'newsletter', DRAFT],
    ['get_content', 'newsletters', {}],
    ['get_insights', 'newsletter_subscribers', {}],
    ['get_insights', 'newsletter_results', {}],
    ['control_release', 'newsletter_send', { ...SEND, brandId: undefined }],
  ])(
    '%s(action=%s) asks a caller with several brands to name one',
    async (name, action, input) => {
      const { client, registry } = build();

      const result = await registry.handleToolCall({
        arguments: { action, input: JSON.parse(JSON.stringify(input)) },
        name,
      });

      expect(JSON.stringify(result)).toContain('brand-2');
      expect(newsletterCalls(client)).toEqual([]);
      expect(client.createApproval).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['now', {}],
    ['at a later time', { scheduledFor: '2099-01-15T09:00:00Z' }],
  ])('a send %s waits for a person and sends nothing', async (_when, extra) => {
    const { client, registry } = build();

    const result = await registry.handleToolCall({
      arguments: { action: 'newsletter_send', input: { ...SEND, ...extra } },
      name: 'control_release',
    });

    expect(client.createApproval).toHaveBeenCalledOnce();
    expect(client.createApproval.mock.calls[0]?.slice(0, 2)).toEqual([
      'send_newsletter',
      { ...SEND, ...extra },
    ]);
    expect(JSON.stringify(result)).toContain('requires approval');
    expect(newsletterCalls(client)).toEqual([]);
  });

  it('never sends on a "confirmed" claim from the caller', async () => {
    const { client, registry } = build();

    await registry.handleToolCall({
      arguments: {
        action: 'newsletter_send',
        input: { ...SEND, confirmed: true },
      },
      name: 'control_release',
    });

    expect(newsletterCalls(client)).toEqual([]);
  });
});
