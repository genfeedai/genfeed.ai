import { getMcpCatalogOperations } from '@genfeedai/actions';
import { LoggerService } from '@libs/logger/logger.service';
import { ClientService } from '@mcp/services/client.service';
import { ToolRegistryService } from '@mcp/services/tool-registry.service';
import { Test } from '@nestjs/testing';

const RUN = { brandId: 'brand-1', runId: 'run-1' };
const SHOTS = ['shot-1', 'shot-2', 'shot-3'];
const HASH = 'a'.repeat(64);

async function build() {
  const client = {
    executeAgentTool: vi.fn().mockResolvedValue({ success: true, data: {} }),
    evaluateMcpToolResult: vi.fn().mockResolvedValue({ outcome: 'allowed' }),
    isApprovalRequired: vi.fn().mockResolvedValue(false),
    createApproval: vi.fn(),
  };
  const logger = {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };
  const module = await Test.createTestingModule({
    providers: [
      { provide: ClientService, useValue: client },
      { provide: LoggerService, useValue: logger },
    ],
  }).compile();
  const registry = new ToolRegistryService(
    module.get(ClientService),
    module.get(LoggerService),
    'user',
    undefined,
    'standard',
  );
  return { client, module, registry };
}

describe('a multi-shot video from a standard connection (#12700)', () => {
  it('routes plan_video and start_video to the storyboard run, and media to one clip', () => {
    const executes = Object.fromEntries(
      getMcpCatalogOperations('generate_media').map((operation) => [
        operation.action,
        operation.executionName,
      ]),
    );

    expect(executes).toMatchObject({
      media: 'generate',
      plan_video: 'storyboard_video',
      start_video: 'start_storyboard_video',
    });
  });

  it('drives a three-shot piece through plan_video and start_video', async () => {
    const { client, module, registry } = await build();
    try {
      const steps: Array<[string, string, Record<string, unknown>]> = [
        [
          'plan_video',
          'storyboard_video',
          {
            action: 'create',
            brandId: 'brand-1',
            brief: 'A dog finds a key, opens a door, walks in.',
            clientRequestId: '4f5a8d1e-6b1c-4a52-9c1c-0d6f5b1f2a10',
          },
        ],
        [
          'plan_video',
          'storyboard_video',
          { ...RUN, action: 'draft_plan', expectedRevision: 1 },
        ],
        [
          'plan_video',
          'storyboard_video',
          { ...RUN, action: 'approve_plan', expectedRevision: 2 },
        ],
        [
          'plan_video',
          'storyboard_video',
          {
            ...RUN,
            action: 'quote',
            expectedRevision: 2,
            shotIds: SHOTS,
            stage: 'draft',
          },
        ],
        [
          'start_video',
          'start_storyboard_video',
          {
            ...RUN,
            expectedRevision: 2,
            inputHash: HASH,
            shotIds: SHOTS,
            stage: 'draft',
          },
        ],
      ];

      for (const [action, executes, input] of steps) {
        client.executeAgentTool.mockClear();
        const result = await registry.handleToolCall({
          name: 'generate_media',
          arguments: { action, input },
        });

        expect(result).not.toMatchObject({ isError: true });
        expect(client.executeAgentTool).toHaveBeenCalledExactlyOnceWith(
          executes,
          input,
          undefined,
        );
      }
    } finally {
      await module.close();
    }
  });
});
