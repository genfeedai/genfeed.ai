import { classifyProviderInputFields } from '@helpers/provider-input-fields.helper';
import { describe, expect, it } from 'vitest';

describe('classifyProviderInputFields', () => {
  const schema = {
    properties: {
      aspect_ratio: { default: 'auto', type: 'string' },
      grounding: { default: true, type: 'boolean' },
      images: { default: [], type: 'array' },
      output_format: { type: 'string' },
      prompt: { type: 'string' },
      style_preset: { type: 'string' },
      tone_map: { default: 'soft', type: 'string' },
    },
    required: ['prompt', 'style_preset', 'tone_map'],
  };

  it('sorts inputs into prompt-bar controls, platform fields and unmapped ones', () => {
    const report = classifyProviderInputFields(schema);
    const kindOf = (name: string) =>
      report.fields.find((field) => field.name === name)?.kind;

    expect(kindOf('aspect_ratio')).toBe('control');
    expect(kindOf('images')).toBe('control');
    expect(kindOf('prompt')).toBe('platform');
    expect(kindOf('output_format')).toBe('platform');
    expect(kindOf('grounding')).toBe('unmapped');
  });

  it('blocks only on unmapped inputs a run cannot do without', () => {
    const report = classifyProviderInputFields(schema);

    expect(report.unmapped.map((field) => field.name)).toEqual([
      'grounding',
      'style_preset',
      'tone_map',
    ]);
    // `tone_map` is required but ships a default, so a run still works.
    expect(report.blocking.map((field) => field.name)).toEqual([
      'style_preset',
    ]);
  });

  it('treats `audio` as a control only when it is a switch', () => {
    const report = classifyProviderInputFields({
      properties: {
        audio: { type: 'string' },
        generate_audio: { type: 'boolean' },
      },
    });

    expect(report.unmapped.map((field) => field.name)).toEqual(['audio']);
  });

  it('reads an empty or missing schema as no inputs', () => {
    expect(classifyProviderInputFields(null).fields).toEqual([]);
    expect(classifyProviderInputFields({}).blocking).toEqual([]);
  });
});
