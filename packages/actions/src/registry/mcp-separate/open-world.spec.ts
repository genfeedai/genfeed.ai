import { describe, expect, it } from 'vitest';
import { toMcpTools } from '../../adapters/to-mcp-tool';
import type { McpWorkflowToolSource } from '../../interfaces/mcp-separate-tool.interface';
import { getToolByName, getToolsForSurface } from '../tool-registry';
import {
  isOpenWorldSeparateTool,
  isOpenWorldWorkflowStep,
  SEPARATE_OPEN_WORLD_OVERRIDES,
} from './open-world';
import {
  declaredWorkflowRun,
  toSeparateMcpTools,
  toSeparateWorkflowTools,
} from './separate-tools';

const tools = new Map(
  toSeparateMcpTools(toMcpTools(getToolsForSurface('mcp'))).map((tool) => [
    tool.name,
    tool,
  ]),
);
const workflow = (
  overrides: Partial<McpWorkflowToolSource> = {},
): McpWorkflowToolSource => ({
  description: 'Makes one',
  effect: 'internal',
  id: 'make-one',
  inputs: [],
  isDestructive: false,
  isOpenWorld: false,
  name: 'Make one',
  variations: 1,
  ...overrides,
});
const workflowTool = (overrides: Partial<McpWorkflowToolSource>) =>
  toSeparateWorkflowTools([workflow(overrides)])[0];

describe('the open-world hint of separate tools', () => {
  it.each([
    ['search_public_ad_library', true],
    ['get_news', true],
    ['find_clip_highlights', true],
    ['generate_image', true],
    ['publish_post_now', true],
    ['get_meta_campaigns', false],
    ['search_knowledge', false],
    ['generate_voiceover', false],
    ['quote_video_upscale', false],
  ])('%s is %s', (name, expected) => {
    expect(tools.get(name)?.annotations.openWorldHint).toBe(expected);
  });

  it('names only listed tools, each once', () => {
    expect(new Set(SEPARATE_OPEN_WORLD_OVERRIDES).size).toBe(
      SEPARATE_OPEN_WORLD_OVERRIDES.length,
    );
    expect(
      SEPARATE_OPEN_WORLD_OVERRIDES.filter((name) => !tools.has(name)),
    ).toEqual([]);
  });

  it('never says a closed tool reaches outside', () => {
    for (const { annotations, description, name } of tools.values())
      if (!annotations.openWorldHint)
        expect(description, name).not.toContain('Reaches services outside');
  });

  it('leaves the shared hints of the other endpoints alone', () => {
    const shared = (name: string) =>
      getToolByName(name)?.annotations?.openWorldHint;
    expect(shared('get_meta_campaigns')).toBe(true);
    expect(shared('search_knowledge')).toBe(true);
    expect(shared('get_news')).toBe(false);
    expect(shared('delete_post')).toBe(false);
  });

  it('counts a step nobody has classified as open world', () => {
    expect(isOpenWorldWorkflowStep('brand-new-step')).toBe(true);
    expect(isOpenWorldWorkflowStep('llm')).toBe(false);
    // With keywords it can search public posts on X.
    expect(isOpenWorldWorkflowStep('trendTrigger')).toBe(true);
  });

  it('marks what can start a live TikTok search as open world', () => {
    expect(isOpenWorldWorkflowStep('trendDigest')).toBe(true);
    expect(isOpenWorldSeparateTool('get_trends', false)).toBe(true);
  });

  it('counts a text step as open world when its model may read the web', () => {
    expect(isOpenWorldWorkflowStep('llm', 'openai/gpt-6-luna')).toBe(false);
    expect(isOpenWorldWorkflowStep('llm', 'openai/gpt-6-luna:online')).toBe(
      true,
    );
    expect(isOpenWorldWorkflowStep('llm', null)).toBe(true);
    expect(isOpenWorldWorkflowStep('textToSpeech', 'any-voice-model')).toBe(
      false,
    );
  });

  it('marks a workflow by its steps and by a web address it takes', () => {
    const urlInput = {
      accepts: 'library-asset-id-or-url',
      key: 'image',
      label: 'Image',
      required: false,
      type: 'image',
    };
    expect(workflowTool({}).annotations.openWorldHint).toBe(false);
    expect(workflowTool({ isOpenWorld: true }).annotations).toMatchObject({
      // Using web content neither publishes nor deletes.
      destructiveHint: false,
      openWorldHint: true,
    });
    expect(workflowTool({ inputs: [urlInput] }).annotations.openWorldHint).toBe(
      true,
    );
    expect(declaredWorkflowRun(workflow({ effect: 'external' }))).toEqual({
      effect: 'external',
      isDestructive: true,
      isOpenWorld: true,
    });
  });
});
