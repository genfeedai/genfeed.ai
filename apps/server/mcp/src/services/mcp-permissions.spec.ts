import {
  getMcpCatalogOperations,
  getToolsForSurface,
  toMcpTools,
} from '@genfeedai/actions';
import { describe, expect, it } from 'vitest';
import { permissionDenial, scopeRules, visibleTools } from './mcp-permissions';

const tools = toMcpTools(getToolsForSurface('mcp'));
describe('MCP permissions', () => {
  it('covers every listed tool and its operations', () => {
    for (const tool of tools) {
      expect(Object.hasOwn(scopeRules, tool.name), tool.name).toBe(true);
      for (const operation of getMcpCatalogOperations(tool.name)) {
        expect(
          permissionDenial(operation.executionName, { scopes: [] })?.code,
          operation.executionName,
        ).toBe('insufficient_scope');
      }
    }
  });
  it('lists a small anonymous catalog', () =>
    expect(
      visibleTools(tools, { anonymous: true }, 'standard')
        .map((t) => t.name)
        .sort(),
    ).toEqual(['check_channel', 'find_tools', 'get_assets', 'get_content']));
  it('checks entitlement separately from key scopes', () => {
    const grant = {
      scopes: ['analytics:read'],
      unavailableModules: ['analytics'],
    };
    expect(
      visibleTools(tools, grant, 'standard').map((t) => t.name),
    ).not.toContain('get_insights');
    expect(permissionDenial('get_insights', grant)?.code).toBe('plan_required');
    expect(permissionDenial('get_insights', { scopes: [] })?.code).toBe(
      'insufficient_scope',
    );
    expect(
      permissionDenial('get_insights', { scopes: ['analytics:read'] }),
    ).toBeUndefined();
  });
  it('removes gated operations and their input schemas without mutating the catalog', () => {
    const source = tools.find((t) => t.name === 'save_post');
    if (!source) throw Error('Missing save_post');
    const [draft] = visibleTools(
      [source],
      { scopes: ['posts:draft'] },
      'standard',
    );
    expect(
      (draft.inputSchema.properties.action as { enum: string[] }).enum,
    ).toContain('post');
    expect(
      (draft.inputSchema.properties.action as { enum: string[] }).enum,
    ).not.toContain('article');
    expect(
      (source.inputSchema.properties.action as { enum: string[] }).enum,
    ).toContain('article');
    expect(
      permissionDenial('create_article_draft', { scopes: ['posts:draft'] })
        ?.code,
    ).toBe('insufficient_scope');
  });
});
