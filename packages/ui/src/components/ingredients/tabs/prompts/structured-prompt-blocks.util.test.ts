import { describe, expect, it } from 'vitest';
import {
  diffHumanStructuredPromptSections,
  formatHumanStructuredPrompt,
} from './structured-prompt-blocks.util';

describe('formatHumanStructuredPrompt', () => {
  it('renders image slots as scannable ALL-CAPS blocks with provenance precedence', () => {
    const view = formatHumanStructuredPrompt(
      {
        action: 'Pausing mid-sip',
        assetType: 'image',
        avoid: ['watermarks', 'extra fingers'],
        camera: 'Close-up eye-level',
        intent: 'Candid founder launch photo',
        lens: '50mm f/1.8',
        lighting: 'Golden hour side sunlight',
        mood: 'Warm and authentic',
        scene: 'Sunlit minimalist coffee shop',
        style: 'Editorial documentary photography',
        subject: 'Founder holding an espresso cup',
      },
      {
        camera: 'user',
        lens: 'enhanced',
        lighting: 'brand',
        subject: 'enhanced',
      },
    );

    expect(view.sections.map((section) => section.heading)).toEqual([
      'INTENT',
      'SUBJECT',
      'ACTION',
      'SCENE',
      'CAMERA',
      'LIGHTING',
      'STYLE & MOOD',
      'AVOID',
    ]);
    expect(view.sections.find((s) => s.key === 'camera')).toMatchObject({
      source: 'user',
      value: 'Close-up eye-level, 50mm f/1.8',
    });
    expect(view.sections.find((s) => s.key === 'lighting')?.source).toBe(
      'brand',
    );
    expect(view.text).toContain('INTENT\nCandid founder launch photo');
    expect(view.text).toContain('AVOID\nwatermarks, extra fingers');
  });

  it('renders music and voice structured prompts cleanly', () => {
    const music = formatHumanStructuredPrompt({
      assetType: 'music',
      genre: 'Warm indie electronic',
      instruments: ['analog synth', 'soft piano'],
      tempo: '118 BPM',
      vocals: 'Instrumental only',
    });
    expect(music.sections.map((s) => s.heading)).toEqual([
      'GENRE',
      'TEMPO',
      'INSTRUMENTS',
      'VOCALS',
    ]);

    const voice = formatHumanStructuredPrompt({
      assetType: 'voice',
      delivery: 'Warm, confident',
      emphasis: ['Genfeed'],
      isVerbatim: true,
      pacing: 'measured',
      script: 'Welcome to Genfeed.',
    });
    expect(voice.sections).toEqual([
      { heading: 'MODE', key: 'mode', value: 'Verbatim' },
      { heading: 'SCRIPT', key: 'script', value: 'Welcome to Genfeed.' },
      { heading: 'DELIVERY', key: 'delivery', value: 'Warm, confident' },
      { heading: 'PACING', key: 'pacing', value: 'measured' },
      { heading: 'EMPHASIS', key: 'emphasis', value: 'Genfeed' },
    ]);
  });
});

describe('diffHumanStructuredPromptSections', () => {
  it('classifies added, changed, removed, and unchanged sections', () => {
    const rows = diffHumanStructuredPromptSections(
      {
        assetType: 'image',
        lighting: 'Overcast daylight',
        scene: 'Downtown studio',
        subject: 'Product bottle',
      },
      {
        assetType: 'image',
        camera: 'Macro close-up',
        lighting: 'Golden hour rim light',
        subject: 'Product bottle',
      },
    );

    expect(rows).toEqual([
      {
        after: 'Product bottle',
        before: 'Product bottle',
        heading: 'SUBJECT',
        key: 'subject',
        status: 'unchanged',
      },
      {
        before: 'Downtown studio',
        heading: 'SCENE',
        key: 'scene',
        status: 'removed',
      },
      {
        after: 'Golden hour rim light',
        before: 'Overcast daylight',
        heading: 'LIGHTING',
        key: 'lighting',
        status: 'changed',
      },
      {
        after: 'Macro close-up',
        heading: 'CAMERA',
        key: 'camera',
        status: 'added',
      },
    ]);
  });
});
