import { describe, expect, it } from 'vitest';
import { pickStructuredPromptDtoFields } from './agent-media-structured-prompt.util';

describe('pickStructuredPromptDtoFields', () => {
  it('maps image structured slots including avoid -> blacklists', () => {
    expect(
      pickStructuredPromptDtoFields('image', {
        structuredPrompt: {
          avoid: ['watermarks', 'extra fingers'],
          camera: 'Close-up',
          intent: 'Founder launch portrait',
          lighting: 'Golden hour',
          subject: 'Founder holding espresso',
          tempo: '120 BPM', // ignored for image
        },
      }),
    ).toEqual({
      blacklists: ['watermarks', 'extra fingers'],
      camera: 'Close-up',
      intent: 'Founder launch portrait',
      lighting: 'Golden hour',
      subject: 'Founder holding espresso',
    });
  });

  it('maps video structured slots including cameraMovement, sounds, speech, and avoid', () => {
    expect(
      pickStructuredPromptDtoFields('video', {
        structuredPrompt: {
          action: 'Pours espresso slowly',
          avoid: ['flicker'],
          cameraMovement: 'Smooth dolly-in',
          sounds: ['espresso hiss'],
          speech: 'Morning starts here.',
        },
      }),
    ).toEqual({
      action: 'Pours espresso slowly',
      blacklists: ['flicker'],
      cameraMovement: 'Smooth dolly-in',
      sounds: ['espresso hiss'],
      speech: 'Morning starts here.',
    });
  });

  it('maps music structured slots cleanly', () => {
    expect(
      pickStructuredPromptDtoFields('music', {
        structuredPrompt: {
          avoid: ['heavy distortion'],
          genre: 'Indie electronic',
          instruments: ['analog synth', 'soft piano'],
          mood: 'uplifting',
          tempo: '118 BPM',
          vocals: 'Instrumental only',
        },
      }),
    ).toEqual({
      avoid: ['heavy distortion'],
      genre: 'Indie electronic',
      instruments: ['analog synth', 'soft piano'],
      mood: 'uplifting',
      tempo: '118 BPM',
      vocals: 'Instrumental only',
    });
  });

  it('maps voice structured slots and lets top-level isVerbatim take precedence', () => {
    expect(
      pickStructuredPromptDtoFields('voice', {
        isVerbatim: false,
        structuredPrompt: {
          delivery: 'Warm, confident',
          emphasis: ['Genfeed'],
          intent: '30s launch voiceover',
          isVerbatim: true,
          pacing: 'measured',
        },
      }),
    ).toEqual({
      delivery: 'Warm, confident',
      emphasis: ['Genfeed'],
      intent: '30s launch voiceover',
      isVerbatim: false,
      pacing: 'measured',
    });
  });

  it('passes the scene fact slots through for image and video, not for music', () => {
    const structuredPrompt = {
      constraints: 'One ball.',
      continuity: 'Same court as the start frame.',
      layout: 'Vincent far side, opponent near side.',
      scale: 'Racket 68 cm.',
    };
    const facts = structuredPrompt;
    expect(
      pickStructuredPromptDtoFields('image', { structuredPrompt }),
    ).toEqual(facts);
    expect(
      pickStructuredPromptDtoFields('video', { structuredPrompt }),
    ).toEqual(facts);
    expect(
      pickStructuredPromptDtoFields('music', { structuredPrompt }),
    ).toEqual({});
  });
});
