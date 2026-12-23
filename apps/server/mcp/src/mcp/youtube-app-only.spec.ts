import { MCP_RUNNABLE_WORKFLOWS } from '@genfeedai/actions';
import { createMockLogger } from '@libs/logger/logger.mock';
import {
  buildMcpServerInstructions,
  getMcpServerInfo,
  MCP_SERVER_CAPABILITIES,
} from '@mcp/mcp/server-identity';
import type { ClientService } from '@mcp/services/client.service';
import { ToolRegistryService } from '@mcp/services/tool-registry.service';
import { describe, expect, it } from 'vitest';

/** Tools that take a public YouTube link, which stay open to outside agents. */
const PUBLIC_LINK_TOOLS: ReadonlySet<string> = new Set(['run_video_project']);

/** The wordings that tell an outside agent YouTube is not available to it. */
const APP_ONLY_WORDING =
  /YouTube (?:(?:trends )?(?:is|are) available only in the Genfeed app|in the Genfeed app only)/gi;

/**
 * A catalog workflow outside agents run, which makes a file such as a
 * thumbnail. The API's `mcp-catalog-workflows.contract.spec.ts` fails when one
 * named after YouTube reads from it or publishes to it.
 */
function isRunnableWorkflowChoice(value: object): boolean {
  return (
    'const' in value &&
    typeof value.const === 'string' &&
    Object.hasOwn(MCP_RUNNABLE_WORKFLOWS, value.const)
  );
}

/** Where a value names YouTube, in a key or a text, apart from that wording. */
function youtubeMentions(value: unknown, path: string): string[] {
  if (typeof value === 'string') {
    return /youtu/i.test(value.replace(APP_ONLY_WORDING, ''))
      ? [`${path}: ${value}`]
      : [];
  }
  if (value === null || typeof value !== 'object') return [];
  if (isRunnableWorkflowChoice(value)) return [];
  return Object.entries(value).flatMap(([key, item]) => [
    ...(/youtu/i.test(key) ? [`${path}.${key}`] : []),
    ...youtubeMentions(item, `${path}.${key}`),
  ]);
}

describe('YouTube in everything an outside agent is sent on connecting', () => {
  it('has no prompts to check', () => {
    expect(Object.keys(MCP_SERVER_CAPABILITIES).sort()).toEqual([
      'resources',
      'tools',
    ]);
  });

  describe.each(['standard', 'claude', 'admin'] as const)(
    'on the %s connection',
    (accessMode) => {
      // The highest role lists every tool any caller can see.
      const registry = new ToolRegistryService(
        {} as unknown as ClientService,
        createMockLogger(),
        'superadmin',
        undefined,
        accessMode,
      );

      it('is not named by the server info, instructions or resources', () => {
        expect(
          youtubeMentions(
            {
              info: getMcpServerInfo(
                'https://mcp.example.com/mcp',
                'https://example.com',
                accessMode,
              ),
              instructions: buildMcpServerInstructions(accessMode),
              resources: registry.getResources(),
            },
            accessMode,
          ),
        ).toEqual([]);
      });

      it('is not offered by any tool, field or choice', () => {
        const tools = registry.getTools();
        expect(tools.length).toBeGreaterThan(0);
        expect(
          tools
            .filter(({ name }) => !PUBLIC_LINK_TOOLS.has(name))
            .flatMap((tool) => youtubeMentions(tool, tool.name)),
        ).toEqual([]);
      });
    },
  );
});
