import {
  getMcpCatalogOperations,
  getToolsForSurface,
  type McpToolOutput,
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
    ['get_chat_reply', 'brands:read'],
    ['generate_visual_code', 'videos:create'],
    ['add_character_pictures', 'images:create'],
    ['reorder_character_pictures', 'images:create'],
    ['remove_character_picture', 'images:create'],
    ['check_character', 'images:create'],
    ['merge_characters', 'images:create'],
    ['delete_character', 'images:create'],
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
  it('offers channel readiness only to a connection the API answers', () => {
    const code = (scope: string) =>
      permissionDenial('get_brand_publishing_readiness', { scopes: [scope] })
        ?.code;
    expect(code('brands:read')).toBe('insufficient_scope');
    expect(code('credentials:read')).toBeUndefined();
    expect(code('posts:draft')).toBeUndefined();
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

  describe.each([
    ['full', undefined],
    ['draft-only', { scopes: ['posts:draft'] }],
    ['read-only', { scopes: ['posts:read', 'brands:read', 'videos:read'] }],
    ['workflow', { scopes: ['workflows:read', 'workflows:write'] }],
    ['anonymous', { anonymous: true }],
  ])('on a %s connection', (_name, grant) => {
    const listed = grant ? visibleTools(tools, grant, 'standard') : tools;

    it('defines every action completely', () => {
      expect(listed.length).toBeGreaterThan(0);
      for (const tool of listed) {
        const { action, input } = tool.inputSchema.properties as {
          action?: { enum: string[] };
          input?: { anyOf: DefinedAction[] };
        };
        if (getMcpCatalogOperations(tool.name).length === 0) continue;
        expect(input?.anyOf.map(({ title }) => title)).toEqual(action?.enum);
        for (const option of input?.anyOf ?? []) {
          const label = `${tool.name}.${option.title}`;
          expect(option.description?.length, label).toBeGreaterThan(20);
          expect(option.type, label).toBe('object');
          expect(option.properties, label).toBeDefined();
        }
      }
    });

    it('names no tool or action it does not list', () => {
      expect(unavailableNames(listed)).toEqual([]);
    });
  });

  it('finds a name that never was a tool, such as a removed reader', () => {
    const [tool] = tools;
    expect(
      unavailableNames([
        { ...tool, description: 'Read back with get_video_projects.' },
      ]),
    ).toContain(`${tool.name}: get_video_projects`);
  });
});

interface DefinedAction {
  description?: string;
  properties?: unknown;
  title?: string;
  type?: string;
}

/** The leading verbs of tool names, so other snake_case words are left alone. */
const TOOL_VERBS = [
  ...new Set(
    getToolsForSurface('mcp').map(({ name }) =>
      name.slice(0, name.indexOf('_')),
    ),
  ),
].join('|');

/** Tool names and `tool(action=x)` calls in a listing that it does not offer. */
function unavailableNames(listed: McpToolOutput[]): string[] {
  const actions = new Map(
    listed.map(({ inputSchema, name }) => [
      name,
      (inputSchema.properties.action as { enum?: string[] } | undefined)
        ?.enum ?? [],
    ]),
  );
  const values = new Set<string>();
  const texts: Array<{ owner: string; text: string }> = [];
  const walk = (value: unknown, owner: string, key = ''): void => {
    if (typeof value === 'string') {
      if (key === 'description') texts.push({ owner, text: value });
      else values.add(value);
    } else if (value !== null && typeof value === 'object') {
      for (const [name, child] of Object.entries(value)) {
        if (!Array.isArray(value)) values.add(name);
        walk(child, owner, name);
      }
    }
  };
  for (const { description, inputSchema, name } of listed)
    walk({ description, inputSchema }, name);
  const call = new RegExp(
    `(?<!\\w)((?:${TOOL_VERBS})_\\w+)(?:\\(action=([^)]*)\\))?`,
    'g',
  );
  return texts.flatMap(({ owner, text }) =>
    [...text.matchAll(call)].flatMap(([match, name, selection]) => {
      const offered = actions.get(name);
      // Not a tool here: fine only when it is a field or value of a schema.
      if (!offered) return values.has(name) ? [] : [`${owner}: ${name}`];
      const missing = (selection?.split(/,| or | and /) ?? [])
        .map((action) => action.trim())
        .filter((action) => action && !offered.includes(action));
      return missing.length ? [`${owner}: ${match}`] : [];
    }),
  );
}
