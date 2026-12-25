import { describe, expect, it } from 'vitest';
import { AGENT_UI_TOOLS } from './ui.tools';

describe('prepare_generation model suggestions', () => {
  it('excludes the retired image choices and keeps their supported siblings', () => {
    const model = AGENT_UI_TOOLS.find(
      (tool) => tool.name === 'prepare_generation',
    )?.parameters.properties.model;
    if (!model || typeof model !== 'object' || !('description' in model))
      throw new Error('Missing model parameter');
    const { description } = model;
    expect(description).toContain('google/nano-banana-2.1');
    expect(description).toContain('openai/gpt-image-2.5-flare');
    expect(description).not.toMatch(
      /(?:google\/nano-banana|openai\/gpt-image-(?:1\.5|2))(?=,|\s|$)/,
    );
  });
});
