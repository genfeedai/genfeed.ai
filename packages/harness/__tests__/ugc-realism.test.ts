import { describe, expect, it } from 'vitest';
import { composeContentHarnessBrief } from '../src/compose';
import { CORE_CONTENT_HARNESS_PACK } from '../src/defaults';
import { buildMediaPromptFromHarness } from '../src/media-prompt';
import { ContentHarnessRegistry } from '../src/registry';
import type { ContentHarnessInput, ContentKind } from '../src/types';
import { UGC_REALISM_HARNESS_PACK } from '../src/ugc-realism';

function registry(): ContentHarnessRegistry {
  const packs = new ContentHarnessRegistry();
  packs.registerPack(CORE_CONTENT_HARNESS_PACK);
  packs.registerPack(UGC_REALISM_HARNESS_PACK);
  return packs;
}

function input(contentType: ContentKind, topic: string): ContentHarnessInput {
  return {
    brandName: 'Acme',
    intent: { contentType, objective: 'awareness', topic },
  };
}

async function compose(contentType: ContentKind, topic: string) {
  return composeContentHarnessBrief(registry(), input(contentType, topic), {
    surface: 'media',
  });
}

describe('UGC_REALISM_HARNESS_PACK', () => {
  it('is a media-surface pack', () => {
    expect(UGC_REALISM_HARNESS_PACK.id).toBe('ugc-realism');
    expect(UGC_REALISM_HARNESS_PACK.surfaces).toEqual(['media']);
  });

  it('applies to every ugc brief', async () => {
    const brief = await compose('ugc', 'Our new lip gloss');

    expect(brief.appliedPacks).toContain('ugc-realism');
    expect(brief.styleDirectives.join(' ')).toContain('real phone clip');
    expect(brief.guardrails.join(' ')).toContain('ring light');
  });

  it.each([
    'Generate a UGC video of a woman holding a serum',
    'A selfie clip of someone talking to her phone about the app',
    'Creator video reviewing the new sneakers',
    'A woman speaking straight into the camera about her morning routine',
    'A woman in a talk-to-camera clip explaining her morning routine',
  ])('applies to the video request "%s"', async (topic) => {
    const brief = await compose('video', topic);

    expect(brief.appliedPacks).toContain('ugc-realism');
  });

  it('stays out of a video request that is not a creator clip', async () => {
    const brief = await compose('video', 'Aerial shot of a coastline at dusk');

    expect(brief.appliedPacks).not.toContain('ugc-realism');
  });

  it('stays out of a scenic clip that only has someone looking at the camera', async () => {
    const brief = await compose(
      'video',
      'A cinematic close-up of a dog looking at the camera in a forest',
    );

    expect(brief.appliedPacks).not.toContain('ugc-realism');
  });

  it('stays out of stills and music', async () => {
    const image = await compose('image', 'A UGC selfie of a woman');
    const music = await compose('music', 'A UGC selfie soundtrack');

    expect(image.appliedPacks).not.toContain('ugc-realism');
    expect(music.appliedPacks).not.toContain('ugc-realism');
  });

  it('never reaches the copy surface', async () => {
    const brief = await composeContentHarnessBrief(
      registry(),
      input('ugc', 'Our new lip gloss'),
      { surface: 'copy' },
    );

    expect(brief.appliedPacks).not.toContain('ugc-realism');
  });

  it('reaches the video prompt as brand look, not as copy rules', async () => {
    const brief = await compose('ugc', 'A creator showing the app');

    const prompt = buildMediaPromptFromHarness(
      'A creator showing the app',
      brief,
    );

    expect(prompt).toContain('A creator showing the app');
    expect(prompt).toContain('real phone clip');
    expect(prompt).toContain('visible pores');
  });
});
