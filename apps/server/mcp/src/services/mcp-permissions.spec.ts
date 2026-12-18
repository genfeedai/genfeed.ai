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
  it.each([
    ['get_workflow_status', 'videos:read'],
    ['get_social_conversations', 'brands:read'],
    ['get_clipper_project', 'articles:read'],
    ['create_chat', 'posts:draft'],
    ['generate_visual_code', 'videos:create'],
  ])(
    'denies %s through its merged tool without the module grant',
    (name, scope) => {
      expect(permissionDenial(name, { scopes: [scope] })?.code).toBe(
        'insufficient_scope',
      );
    },
  );
  it('keeps owner operations out of a member grant even with settings scopes', () => {
    const grant = {
      scopes: ['brand-settings:write'],
      canManageSettings: false,
    };
    expect(permissionDenial('manage_brand_settings', grant)?.code).toBe(
      'forbidden_role',
    );
    expect(
      visibleTools(tools, grant, 'standard').map((tool) => tool.name),
    ).not.toContain('setup_brand');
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
