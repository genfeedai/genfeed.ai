import { describe, expect, it } from 'vitest';
import { getToolByName, getToolsForSurface } from './tool-registry';

describe('generation harness catalog', () => {
  it.each(['generate', 'enhance_prompt', 'prepare_generation'])(
    'declares bounded skill selections on %s',
    (name) => {
      expect(
        getToolByName(name)?.parameters.properties.requestedSkillSlugs,
      ).toMatchObject({
        type: 'array',
        maxItems: 8,
        items: { type: 'string', maxLength: 160 },
      });
      expect(getToolByName(name)?.parameters.properties.harness).toMatchObject({
        type: 'boolean',
      });
    },
  );

  it.each(['agent', 'mcp'] as const)(
    'exposes the implemented preview on %s',
    (surface) => {
      // MCP lists prompt enhancement as an action of the merged generate_text.
      const name = surface === 'mcp' ? 'generate_text' : 'enhance_prompt';
      expect(
        getToolsForSurface(surface).find((tool) => tool.name === name),
      ).toBeDefined();
      expect(getToolByName('enhance_prompt')).toMatchObject({
        creditCost: 1,
        mutationPolicy: 'direct',
      });
    },
  );
  it.each(['agent', 'mcp'] as const)(
    'exposes settings on %s without credit charges',
    (surface) => {
      const tools = getToolsForSurface(surface);
      // MCP lists the options reader as the merged get_generation_catalog.
      // Settings are an action of the merged setup_brand.
      for (const name of surface === 'mcp'
        ? ['get_generation_catalog', 'setup_brand']
        : ['get_generation_options', 'set_generation_settings']) {
        expect(tools.find((tool) => tool.name === name)).toMatchObject({
          creditCost: 0,
        });
      }
    },
  );
  it('routes settings writes through mutation authorization', () => {
    expect(getToolByName('set_generation_settings')?.mutationPolicy).toBe(
      'direct',
    );
    expect(
      getToolByName('get_generation_options')?.mutationPolicy,
    ).toBeUndefined();
    expect(getToolByName('get_generation_options')?.toolset).toBe('generation');
    expect(getToolByName('get_generation_cost')).toBeUndefined();
    expect(getToolByName('get_generation_settings')).toBeUndefined();
  });
  it('declares a strict optional boolean on generate', () => {
    const tool = getToolByName('generate');
    expect(tool?.parameters.properties.harness).toMatchObject({
      type: 'boolean',
    });
    expect(tool?.parameters.required).not.toContain('harness');
  });

  it('declares idempotencyKey on generate as an optional bounded string', () => {
    const tool = getToolByName('generate');
    expect(tool?.parameters.properties.idempotencyKey).toMatchObject({
      maxLength: 80,
      minLength: 1,
      type: 'string',
    });
    expect(tool?.parameters.required).not.toContain('idempotencyKey');
  });

  it('declares the explicit raw opt-out on generate as an optional single-value enum', () => {
    const tool = getToolByName('generate');
    expect(tool?.parameters.properties.brandMode).toMatchObject({
      enum: ['raw'],
      type: 'string',
    });
    expect(tool?.parameters.required).not.toContain('brandMode');
  });

  it('says that a clip too long for one model is refused, not shortened', () => {
    expect(getToolByName('generate')?.description).toContain(
      'refused, never shortened: plan several clips instead',
    );
    expect(getToolByName('prepare_generation')?.description).toContain(
      'A clip longer than any model makes gets no card',
    );
  });

  it('tells generate to use a key from get_generation_options', () => {
    const generate = getToolByName('generate');
    const generateFields = generate?.parameters.properties as
      | Record<string, { description?: string }>
      | undefined;
    expect(generate?.description).toContain('get_generation_options');
    expect(generateFields?.model?.description).toContain(
      'get_generation_options',
    );
    expect(generateFields?.resolution?.description).toContain(
      'black-forest-labs/flux-3-image',
    );
    expect(generateFields?.resolution?.description).not.toContain(
      'Image (FLUX.3)',
    );
    const options = getToolByName('get_generation_options');
    const optionFields = options?.parameters.properties as
      | Record<string, { description?: string }>
      | undefined;
    expect(options?.description).toContain('models');
    expect(optionFields?.modelKey?.description).toContain('MODEL_UNAVAILABLE');
    const transformFields = getToolByName('transform_media')?.parameters
      .properties as Record<string, { description?: string }> | undefined;
    expect(transformFields?.model?.description).toContain(
      'get_generation_options',
    );
  });

  it('publishes the video audio toggle on get_generation_options so audio-on pricing is reachable', () => {
    const properties = getToolByName('get_generation_options')?.parameters
      .properties as Record<string, { type?: string }> | undefined;
    expect(properties?.isAudioEnabled).toMatchObject({ type: 'boolean' });
  });
});
