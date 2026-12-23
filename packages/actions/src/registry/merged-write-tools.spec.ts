import { describe, expect, it } from 'vitest';
import { toMcpTools } from '../adapters/to-mcp-tool';
import { getToolByName, getToolsForSurface } from './tool-registry';

describe('generate_content as the single content generation tool', () => {
  const tool = getToolByName('generate_content');

  it('is available on the agent and on MCP in the content toolset', () => {
    expect(tool?.surfaces).toMatchObject({ agent: true, mcp: true });
    expect(tool?.toolset).toBe('content');
    expect(tool?.mutationPolicy).toBe('direct');
  });

  it('keeps batch generation as a separate approval-required tool', () => {
    expect(getToolByName('generate_turbo_content')?.mutationPolicy).toBe(
      'approval-required',
    );
  });

  it('generates saved articles as well as social text', () => {
    expect(tool?.parameters.properties.type).toMatchObject({
      enum: expect.arrayContaining(['article', 'x-article', 'post']),
    });
    expect(tool?.parameters.required).toEqual(['topic', 'type']);
    expect(Object.keys(tool?.parameters.properties ?? {})).toEqual(
      expect.arrayContaining([
        'keywords',
        'length',
        'targetAudience',
        'tone',
        'variationsCount',
      ]),
    );
  });

  it('bounds LinkedIn variations at five', () => {
    expect(tool?.parameters.properties.variationsCount).toMatchObject({
      maximum: 5,
      minimum: 1,
    });
  });

  it('removes the MCP-only LinkedIn and article generators', () => {
    expect(getToolByName('generate_linkedin_content')).toBeUndefined();
    expect(getToolByName('create_article')).toBeUndefined();
    expect(getToolByName('create_article_draft')?.surfaces).toMatchObject({
      mcp: true,
    });
  });
});

describe('get_generation_options', () => {
  const tool = getToolByName('get_generation_options');

  it('is one agent and MCP generation-options tool with an optional type that only reads', () => {
    expect(tool?.surfaces).toMatchObject({ agent: true, mcp: true });
    expect(tool?.toolset).toBe('generation');
    expect(tool?.mutationPolicy).toBeUndefined();
    expect(tool?.annotations).toEqual({
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
      readOnlyHint: true,
    });
    expect(tool?.parameters.required ?? []).toEqual([]);
    expect(tool?.parameters.properties.type).toMatchObject({
      enum: ['image', 'image-edit', 'video', 'voice', 'music', 'avatar'],
    });
  });

  it('replaces the separate cost and settings readers', () => {
    expect(getToolByName('get_generation_cost')).toBeUndefined();
    expect(getToolByName('get_generation_settings')).toBeUndefined();
    expect(getToolByName('set_generation_settings')).toBeDefined();
  });
});

describe('MCP listing after the write-tool merges', () => {
  it('advertises the avatar duration input and separate provider estimate on the public options action', () => {
    const catalog = toMcpTools(getToolsForSurface('mcp')).find(
      (tool) => tool.name === 'get_generation_catalog',
    );
    const input = catalog?.inputSchema.properties.input as {
      anyOf: Array<{ description: string; title: string }>;
    };
    expect(input.anyOf.find(({ title }) => title === 'options')).toMatchObject({
      description: expect.stringMatching(
        /type avatar.*duration in seconds.*providerEstimateUsd.*BYOK/,
      ),
    });
  });

  it('lists generate_media and get_generation_catalog', () => {
    const names = new Set<string>(
      getToolsForSurface('mcp').map((tool) => tool.name),
    );
    expect(names.has('generate_media')).toBe(true);
    expect(names.has('get_generation_catalog')).toBe(true);
    expect(names.has('generate_text')).toBe(true);
    for (const removed of [
      'edit_image',
      'reframe_image',
      'upscale_image',
      'merge_videos',
      'get_generation_cost',
      'get_generation_settings',
      'generate_linkedin_content',
      'create_article',
    ]) {
      expect(names.has(removed), removed).toBe(false);
    }
  });
});
