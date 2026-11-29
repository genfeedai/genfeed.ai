// @ts-nocheck

import { WORKFLOW_TEMPLATES as GENERATION_WORKFLOW_TEMPLATES } from '@api/collections/workflows/templates/workflow-templates';
import { MusicSourceType } from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';

describe('GenerationTemplates', () => {
  it('registers the X landscape avatar workflow starter', () => {
    const template =
      GENERATION_WORKFLOW_TEMPLATES['avatar-ugc-x-landscape-heygen'];

    expect(template).toBeDefined();
    expect(template.id).toBe('avatar-ugc-x-landscape-heygen');
    expect(template.name).toBe('Avatar UGC for X (HeyGen)');
  });

  it('keeps the same four runtime inputs as the portrait avatar workflow', () => {
    const template =
      GENERATION_WORKFLOW_TEMPLATES['avatar-ugc-x-landscape-heygen'];

    expect(template.inputVariables?.map((variable) => variable.key)).toEqual([
      'script',
      'photoUrl',
      'clonedVoiceId',
      'audioUrl',
    ]);
  });

  it('builds the expected node graph for avatar, captions, music, and output', () => {
    const template =
      GENERATION_WORKFLOW_TEMPLATES['avatar-ugc-x-landscape-heygen'];
    const avatarNode = template.nodes?.find(
      (node) => node.id === 'ai-avatar-video',
    );
    const captionsNode = template.nodes?.find(
      (node) => node.id === 'effect-captions',
    );
    const musicNode = template.nodes?.find(
      (node) => node.id === 'music-source',
    );
    const soundOverlayNode = template.nodes?.find(
      (node) => node.id === 'sound-overlay',
    );

    expect(avatarNode?.data.config.parameters.aspectRatio).toBe('16:9');
    expect(captionsNode?.data.config.parameters).toMatchObject({
      fontColor: '#FFFFFF',
      fontSize: 48,
      position: 'bottom',
      style: 'dynamic',
    });
    expect(musicNode?.data.config.parameters.sourceType).toBe(
      MusicSourceType.LIBRARY,
    );
    expect(soundOverlayNode?.data.config.parameters).toMatchObject({
      audioVolume: 30,
      mixMode: 'background',
      videoVolume: 100,
    });

    expect(template.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: 'ai-avatar-video',
          target: 'effect-captions',
          targetHandle: 'video',
        }),
        expect.objectContaining({
          source: 'effect-captions',
          target: 'sound-overlay',
          targetHandle: 'videoUrl',
        }),
        expect.objectContaining({
          source: 'music-source',
          target: 'sound-overlay',
          targetHandle: 'soundUrl',
        }),
        expect.objectContaining({
          source: 'sound-overlay',
          target: 'workflow-output-video',
        }),
      ]),
    );
  });

  it('registers the virtual staging rescue starter', () => {
    const template = GENERATION_WORKFLOW_TEMPLATES['virtual-staging-rescue'];

    expect(template).toBeDefined();
    expect(template.category).toBe('real-estate');
    expect(template.inputVariables?.map((variable) => variable.key)).toEqual([
      'sourcePhoto',
      'roomType',
      'stylePreset',
      'listingTier',
    ]);
    expect(
      template.nodes?.filter(
        (node) => node.data.config.actionId === 'imageGen',
      ),
    ).toHaveLength(2);
  });

  it('registers the floor plan interior preview starter', () => {
    const template =
      GENERATION_WORKFLOW_TEMPLATES['floor-plan-interior-preview'];

    expect(template).toBeDefined();
    expect(template.category).toBe('real-estate');
    expect(template.inputVariables?.map((variable) => variable.key)).toEqual([
      'floorPlanImage',
      'propertyType',
      'targetSpace',
      'stylePreset',
    ]);
    expect(
      template.nodes?.filter(
        (node) => node.data.config.actionId === 'imageGen',
      ),
    ).toHaveLength(3);
    expect(template.description).toContain('layout-faithful');
  });

  it('registers founder GTM workflow starters for posts, threads, newsletters, and illustrations', () => {
    expect(GENERATION_WORKFLOW_TEMPLATES['founder-x-post']).toBeDefined();
    expect(GENERATION_WORKFLOW_TEMPLATES['founder-x-thread']).toBeDefined();
    expect(GENERATION_WORKFLOW_TEMPLATES['founder-newsletter']).toBeDefined();
    expect(
      GENERATION_WORKFLOW_TEMPLATES['founder-editorial-illustration'],
    ).toBeDefined();
  });

  it('registers the YouTube thumbnail and script starter from the core archive', () => {
    const template = GENERATION_WORKFLOW_TEMPLATES['youtube-thumbnail-script'];

    expect(template).toBeDefined();
    expect(template.name).toBe('YouTube Thumbnail and Script Generator');
    expect(template.category).toBe('generation');
    expect(template.inputVariables?.map((variable) => variable.key)).toEqual([
      'titleText',
      'thumbnailConcept',
      'targetAudience',
      'visualStyle',
      'referenceImage',
      'topicContext',
    ]);
    expect(
      template.nodes?.filter(
        (node) => node.data.config.actionId === 'imageGen',
      ),
    ).toHaveLength(3);
    expect(
      template.nodes?.some((node) => node.data.config.actionId === 'llm'),
    ).toBe(true);
    expect(template.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: 'workflow-input-youtube-reference',
          target: 'ai-generate-youtube-thumbnail-v1',
          targetHandle: 'image',
        }),
        expect.objectContaining({
          source: 'ai-prompt-constructor-youtube-script',
          target: 'llm-youtube-script',
          targetHandle: 'prompt',
        }),
        expect.objectContaining({
          source: 'llm-youtube-script',
          target: 'workflow-output-youtube-script',
          targetHandle: 'value',
        }),
      ]),
    );
  });
});
