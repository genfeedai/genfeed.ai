import {
  parseStructuredMediaPromptResponse,
  resolveStructuredMediaJsonSchema,
  resolveStructuredMediaPromptContract,
  STRUCTURED_IMAGE_PROMPT_CONTRACT,
  STRUCTURED_VIDEO_PROMPT_CONTRACT,
} from '@api/services/prompt-enhancement/structured-media-prompt-output.util';
import { describe, expect, it } from 'vitest';

describe('structured-media-prompt-output.util', () => {
  it('selects asset-specific contracts and strict JSON schemas', () => {
    expect(resolveStructuredMediaPromptContract('image')).toBe(
      STRUCTURED_IMAGE_PROMPT_CONTRACT,
    );
    expect(resolveStructuredMediaPromptContract('video')).toBe(
      STRUCTURED_VIDEO_PROMPT_CONTRACT,
    );
    expect(resolveStructuredMediaJsonSchema('image').name).toBe(
      'structured_image_prompt',
    );
    expect(resolveStructuredMediaJsonSchema('video').name).toBe(
      'structured_video_prompt',
    );
  });

  it('parses structured JSON, enforces locked user picks, strips intent, and compiles clean prose', () => {
    const raw = JSON.stringify({
      action: 'pausing mid-sip',
      assetType: 'image',
      avoid: ['watermarks', 'extra fingers'],
      camera: 'wide angle shot',
      intent: 'Instagram product launch hero image',
      lens: '50mm',
      lighting: 'neon club lighting',
      mood: 'warm and authentic',
      scene: 'sunlit minimalist coffee shop',
      style: 'cartoon illustration',
      subject: 'startup founder holding a ceramic espresso cup',
      theme: 'black, white, and orange',
      visibleText: null,
    });

    const parsed = parseStructuredMediaPromptResponse(raw, 'image', {
      lockedSlots: {
        camera: 'close-up',
        lighting: 'golden-hour',
        style: 'editorial',
      },
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.structuredPrompt).toEqual({
      action: 'pausing mid-sip',
      assetType: 'image',
      avoid: ['watermarks', 'extra fingers'],
      camera: 'close up',
      intent: 'Instagram product launch hero image',
      lens: '50mm',
      lighting: 'golden hour',
      mood: 'warm and authentic',
      scene: 'sunlit minimalist coffee shop',
      style: 'editorial',
      subject: 'startup founder holding a ceramic espresso cup',
      theme: 'black, white, and orange',
    });
    expect(parsed?.slotProvenance).toEqual({
      action: 'enhanced',
      avoid: 'enhanced',
      camera: 'user',
      intent: 'enhanced',
      lens: 'enhanced',
      lighting: 'user',
      mood: 'enhanced',
      scene: 'enhanced',
      style: 'user',
      subject: 'enhanced',
      theme: 'enhanced',
    });
    expect(parsed?.prompt).not.toContain('Instagram');
    expect(parsed?.prompt).not.toContain('wide angle');
    expect(parsed?.prompt).not.toContain('neon club');
    expect(parsed?.prompt).toContain('Close up, 50mm.');
    expect(parsed?.prompt).toContain('Golden hour.');
    expect(parsed?.prompt).toContain('Editorial, warm and authentic mood.');
    expect(parsed?.negativePrompt).toBe('watermarks, extra fingers');
  });

  it('handles JSON wrapped in markdown fences', () => {
    const fenced =
      '```json\n{"assetType":"video","subject":"a cyclist","action":"rides down a quiet rain-slicked avenue","cameraMovement":"smooth tracking shot","sounds":["tires on wet asphalt"]}\n```';
    const parsed = parseStructuredMediaPromptResponse(fenced, 'video', {
      hasAudio: true,
    });
    expect(parsed?.structuredPrompt.assetType).toBe('video');
    expect(parsed?.prompt).toContain('Ambient audio of tires on wet asphalt.');
  });

  it('keeps reported translations apart from the prompt and drops malformed ones', () => {
    const parsed = parseStructuredMediaPromptResponse(
      JSON.stringify({
        assetType: 'video',
        camera: 'high-angle shot',
        subject: 'a diner',
        vocabulary: [
          { heard: 'from above', term: 'high-angle shot' },
          { heard: 4, term: 'close-up' },
          'close-up',
        ],
      }),
      'video',
    );

    expect(parsed?.vocabulary).toEqual([
      { heard: 'from above', term: 'high-angle shot' },
    ]);
    expect(parsed?.structuredPrompt).not.toHaveProperty('vocabulary');
    expect(parsed?.prompt).not.toContain('from above');
  });

  it('returns null for plain prose replies so callers can fall back gracefully', () => {
    expect(
      parseStructuredMediaPromptResponse(
        'A cinematic photograph of a red bicycle at dawn.',
        'image',
      ),
    ).toBeNull();
  });

  it('parses structured music JSON, locks user genre/tempo, and strips intent', () => {
    const raw = JSON.stringify({
      assetType: 'music',
      avoid: ['cheesy ukulele'],
      genre: 'heavy metal',
      instruments: ['warm analog synths', 'crisp electronic drums'],
      intent: 'SaaS launch trailer background track',
      mood: 'uplifting and confident',
      structure: '4-bar intro building into chorus hook',
      tempo: '140 BPM',
      vocals: 'Instrumental only',
    });

    const parsed = parseStructuredMediaPromptResponse(raw, 'music', {
      lockedSlots: { genre: 'indie-electronic', tempo: '118 BPM' },
    });

    expect(parsed?.structuredPrompt).toMatchObject({
      assetType: 'music',
      genre: 'indie electronic',
      intent: 'SaaS launch trailer background track',
      tempo: '118 BPM',
    });
    expect(parsed?.slotProvenance).toMatchObject({
      genre: 'user',
      instruments: 'enhanced',
      tempo: 'user',
    });
    expect(parsed?.prompt).not.toContain('SaaS launch trailer');
    expect(parsed?.prompt).toContain(
      'Indie electronic, uplifting and confident mood, 118 BPM.',
    );
  });

  it('hard-locks verbatim voice scripts and parses pacing into voiceSettings.speed', () => {
    const exactScript = 'Line one.\n\nLine two — exact copy.';
    const raw = JSON.stringify({
      assetType: 'voice',
      delivery: 'warm, steady',
      emphasis: ['exact'],
      intent: 'Founder product announcement',
      isVerbatim: false,
      pacing: 'measured 0.95x',
      script: 'Completely rewritten copy!',
    });

    const parsed = parseStructuredMediaPromptResponse(raw, 'voice', {
      lockedSlots: { isVerbatim: true, script: exactScript },
    });

    expect(parsed?.prompt).toBe(exactScript);
    expect(parsed?.voiceSettings).toEqual({
      delivery: 'warm, steady',
      pacing: 'measured 0.95x',
      speed: 0.95,
    });
    expect(parsed?.slotProvenance.script).toBe('user');
    expect(parsed?.slotProvenance.delivery).toBe('enhanced');
  });
});
