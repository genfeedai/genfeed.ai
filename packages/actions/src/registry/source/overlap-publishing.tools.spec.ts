import { describe, expect, it } from 'vitest';
import { toMcpTool } from '../../adapters/to-mcp-tool';
import { getToolByName } from '../tool-registry';

/**
 * Agent-mode repurposing only writes for the channels the content engine
 * supports; the service refuses YouTube in agent mode. The schema clients
 * read must say so, or a client offers a call that always fails.
 */
describe('repurpose_post schema', () => {
  const tool = getToolByName('repurpose_post');
  if (!tool) throw new Error('repurpose_post is not registered');
  const exposed = toMcpTool(tool);
  const properties = exposed.inputSchema.properties as Record<
    string,
    { description?: string; enum?: string[] }
  >;

  it('takes YouTube as a target channel but does not offer it to MCP clients', () => {
    expect(tool.parameters.properties.platform).toMatchObject({
      enum: expect.arrayContaining(['youtube']),
    });
    expect(properties.platform?.enum).toEqual([
      'instagram',
      'twitter',
      'linkedin',
      'tiktok',
    ]);
    expect(properties.mode?.enum).toEqual(['deterministic', 'agent']);
  });

  it('limits agent mode to the content-engine channels', () => {
    expect(properties.mode?.description).toContain(
      'for instagram, twitter, linkedin and tiktok only',
    );
    expect(tool.description).toContain('YouTube is deterministic only');
  });

  it('tells MCP clients YouTube is available only in the Genfeed app', () => {
    expect(exposed.description).toContain(
      'YouTube is available only in the Genfeed app',
    );
  });
});
