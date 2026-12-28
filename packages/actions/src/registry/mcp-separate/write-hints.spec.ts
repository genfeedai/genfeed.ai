import { describe, expect, it } from 'vitest';
import { toMcpTools } from '../../adapters/to-mcp-tool';
import { getToolByName, getToolsForSurface } from '../tool-registry';
import { toSeparateMcpTools, toSeparateWorkflowTools } from './separate-tools';
import {
  isDestructiveWorkflowStep,
  SEPARATE_WRITE_OVERRIDES,
} from './write-hints';

const tools = new Map(
  toSeparateMcpTools(toMcpTools(getToolsForSurface('mcp'))).map((tool) => [
    tool.name,
    tool,
  ]),
);

describe('the read-only and destructive hints of separate tools', () => {
  it.each([
    ['get_remix_run', 'read'],
    ['quote_storyboard_video_stage', 'read'],
    ['quote_slideshow_images', 'read'],
    ['quote_ad_versions', 'read'],
    ['list_ad_versions', 'read'],
    ['keep_ad_version', 'changes'],
    ['quote_long_video_stage', 'read'],
    ['search_public_ad_library', 'adds'],
    ['generate_image', 'adds'],
    ['generate_3d_model', 'adds'],
    ['write_content', 'adds'],
    ['create_post', 'changes'],
    ['tag_assets', 'changes'],
    ['add_character_pictures', 'adds'],
    ['reorder_character_pictures', 'changes'],
    ['remove_character_picture', 'changes'],
    ['merge_characters', 'changes'],
    ['delete_character', 'changes'],
    ['dub_video', 'changes'],
    ['generate_voiceover', 'changes'],
    ['generate_avatar_video', 'changes'],
    ['generate_music', 'adds'],
    ['cancel_scheduled_post', 'changes'],
    ['delete_brand', 'changes'],
  ])('%s: %s', (name, expected) => {
    expect(tools.get(name)?.annotations).toMatchObject({
      destructiveHint: expected === 'changes',
      readOnlyHint: expected === 'read',
    });
  });

  it('names only listed tools, each once', () => {
    expect(new Set(SEPARATE_WRITE_OVERRIDES).size).toBe(
      SEPARATE_WRITE_OVERRIDES.length,
    );
    expect(SEPARATE_WRITE_OVERRIDES.filter((name) => !tools.has(name))).toEqual(
      [],
    );
  });

  it('describes a tool the way it is marked', () => {
    for (const { annotations, description, name } of tools.values()) {
      if (!annotations.readOnlyHint)
        expect(description, name).not.toMatch(/Read-only\.( |$)/);
      if (!annotations.destructiveHint)
        expect(description, name).not.toContain('Changes existing data.');
      if (annotations.destructiveHint || annotations.readOnlyHint)
        expect(description, name).not.toContain('Adds data.');
    }
  });

  it('leaves the shared hints of the other endpoints alone', () => {
    const shared = (name: string) => getToolByName(name)?.annotations;
    expect(shared('create_post')?.destructiveHint).toBe(false);
    expect(shared('get_remix_run')?.readOnlyHint).toBe(false);
    expect(shared('generate_content')?.destructiveHint).toBe(true);
  });

  it('marks a workflow by its steps', () => {
    const [tool] = toSeparateWorkflowTools([
      {
        description: 'Refreshes a source',
        effect: 'internal',
        id: 'refresh-source',
        inputs: [],
        isDestructive: true,
        isOpenWorld: false,
        name: 'Refresh source',
        variations: 1,
      },
    ]);
    expect(tool?.annotations.destructiveHint).toBe(true);
    expect(tool?.description).toContain(
      'It can change saved content or bill a provider account',
    );
    expect(isDestructiveWorkflowStep('brand-new-step')).toBe(true);
    expect(isDestructiveWorkflowStep('imageGen')).toBe(false);
    // It marks the trends it replaces as old.
    expect(isDestructiveWorkflowStep('daily-publishing.refresh')).toBe(true);
  });

  it.each([
    'aiAvatarVideo',
    'localizeSpeech',
    'story.generate-song',
    'textToSpeech',
  ])('counts %s as destructive: it can bill a connected account', (step) => {
    expect(isDestructiveWorkflowStep(step)).toBe(true);
  });
});
