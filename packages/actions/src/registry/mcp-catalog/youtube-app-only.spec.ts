import { describe, expect, it } from 'vitest';
import { toMcpTool } from '../../adapters/to-mcp-tool';
import { getToolByName } from '../tool-registry';
import { MCP_CATALOG_TOOLS } from './catalog';

/**
 * YouTube calls from an outside agent are refused, so the text its client reads
 * must not offer them.
 */
describe('YouTube in the text outside agents read', () => {
  const catalogDescription = (name: string): string => {
    const tool = MCP_CATALOG_TOOLS.find((entry) => entry.name === name);
    if (!tool) throw new Error(`${name} is not in the catalog`);
    return tool.description;
  };

  it.each(['save_post', 'control_release'])(
    '%s names YouTube only as available in the Genfeed app',
    (name) => {
      const description = catalogDescription(name);
      const appOnly = 'YouTube is available only in the Genfeed app';
      expect(description).toContain(appOnly);
      expect(description.replace(appOnly, '')).not.toContain('YouTube');
    },
  );

  it('track_post_link offers YouTube to the in-app agent only', () => {
    const tool = getToolByName('track_post_link');
    if (!tool) throw new Error('track_post_link is not registered');
    expect(tool.description).toContain('X or YouTube post');
    expect(toMcpTool(tool).description).not.toContain('YouTube');
  });

  it('create_post offers a YouTube first comment only in the Genfeed app', () => {
    const tool = getToolByName('create_post');
    if (!tool) throw new Error('create_post is not registered');
    const { firstComment } = toMcpTool(tool).inputSchema.properties as Record<
      string,
      { description: string; properties: { platform: { description: string } } }
    >;
    for (const text of [
      firstComment.description,
      firstComment.properties.platform.description,
    ]) {
      expect(text).toMatch(/or youtube in the Genfeed app only/i);
      expect(text.match(/youtube/gi)).toHaveLength(1);
    }
  });
});
