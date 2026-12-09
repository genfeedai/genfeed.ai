import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  diffHumanStructuredPrompts,
  humanizePromptToken,
  mergeCanonicalStructuredPrompts,
  normalizeCanonicalStructuredPrompt,
  renderHumanStructuredPrompt,
  renderModelWirePrompt,
  toLegacyStructuredPromptSlots,
} from '../src/canonical-structured-prompt';

describe('humanizePromptToken', () => {
  it('converts slug tokens to plain words while leaving natural prose untouched', () => {
    expect(humanizePromptToken('3d-animated')).toBe('3D animated');
    expect(humanizePromptToken('golden-hour')).toBe('golden hour');
    expect(humanizePromptToken('low-angle')).toBe('low angle');
    expect(humanizePromptToken('close-up eye-level shot, iPhone 16 Pro')).toBe(
      'close-up eye-level shot, iPhone 16 Pro',
    );
  });
});

describe('mergeCanonicalStructuredPrompts', () => {
  it('always locks explicit user picks over enhanced candidate slots and records provenance', () => {
    const merged = mergeCanonicalStructuredPrompts(
      {
        assetType: 'image',
        camera: 'close-up',
        lighting: 'golden-hour',
        style: 'editorial',
      },
      {
        action: 'pausing mid-sip',
        assetType: 'image',
        camera: 'wide shot',
        intent: 'Candid founder lifestyle photo',
        lighting: 'harsh neon',
        scene: 'sunlit minimalist coffee shop',
        style: 'watercolor',
        subject: 'startup founder holding an espresso cup',
      },
    );

    expect(merged.prompt).toEqual({
      action: 'pausing mid-sip',
      assetType: 'image',
      camera: 'close up',
      intent: 'Candid founder lifestyle photo',
      lighting: 'golden hour',
      scene: 'sunlit minimalist coffee shop',
      style: 'editorial',
      subject: 'startup founder holding an espresso cup',
    });
    expect(merged.provenance).toEqual({
      action: 'enhanced',
      camera: 'user',
      intent: 'enhanced',
      lighting: 'user',
      scene: 'enhanced',
      style: 'user',
      subject: 'enhanced',
    });
  });

  it('never allows candidate enhancement to rewrite a verbatim voice script', () => {
    const exactScript = 'Hello — this is exact legal copy.\n\nRead verbatim.';
    const merged = mergeCanonicalStructuredPrompts(
      {
        assetType: 'voice',
        isVerbatim: true,
        script: exactScript,
      },
      {
        assetType: 'voice',
        delivery: 'warm, measured',
        intent: 'Compliance disclaimer read',
        isVerbatim: false,
        pacing: '0.95x',
        script: 'Hey there! Here is our friendly rewritten disclaimer!',
      },
    );

    expect(merged.prompt).toEqual({
      assetType: 'voice',
      delivery: 'warm, measured',
      intent: 'Compliance disclaimer read',
      isVerbatim: true,
      pacing: '0.95x',
      script: exactScript,
    });
    expect(merged.provenance.script).toBe('user');
    expect(merged.provenance.delivery).toBe('enhanced');
  });

  it('throws when merging different asset types', () => {
    expect(() =>
      mergeCanonicalStructuredPrompts(
        { assetType: 'image', subject: 'a fox' },
        { assetType: 'video', subject: 'a fox' },
      ),
    ).toThrow(/different asset types/);
  });
});

describe('renderHumanStructuredPrompt & diffHumanStructuredPrompts', () => {
  it('renders scannable ALL-CAPS category blocks with empty sections omitted', () => {
    const view = renderHumanStructuredPrompt(
      {
        action: 'pausing mid-sip',
        assetType: 'image',
        avoid: ['watermarks', 'extra fingers'],
        camera: 'close-up eye-level framing',
        intent: 'Authentic founder lifestyle photo for launch post',
        lens: 'iPhone 16 Pro, 4K',
        lighting: 'golden hour side sunlight',
        mood: 'warm and authentic',
        scene: 'sunlit minimalist coffee shop',
        style: 'editorial documentary photography',
        subject: 'startup founder holding a ceramic espresso cup',
      },
      { camera: 'user', lighting: 'user', subject: 'enhanced' },
    );

    expect(view.text).toBe(
      [
        'INTENT\nAuthentic founder lifestyle photo for launch post',
        'SUBJECT\nstartup founder holding a ceramic espresso cup',
        'ACTION\npausing mid-sip',
        'SCENE\nsunlit minimalist coffee shop',
        'CAMERA\nclose-up eye-level framing, iPhone 16 Pro, 4K',
        'LIGHTING\ngolden hour side sunlight',
        'STYLE & MOOD\neditorial documentary photography, warm and authentic',
        'AVOID\nwatermarks, extra fingers',
      ].join('\n\n'),
    );
    expect(view.sections.find((s) => s.key === 'camera')?.source).toBe('user');
    expect(view.sections.find((s) => s.key === 'subject')?.source).toBe(
      'enhanced',
    );
  });

  it('diffs two structured prompts section-by-section', () => {
    const diff = diffHumanStructuredPrompts(
      {
        assetType: 'image',
        camera: 'iPhone 16 Pro, 4K',
        lighting: 'golden hour',
        subject: 'founder in coffee shop',
      },
      {
        assetType: 'image',
        camera: '85mm studio portrait',
        lighting: 'golden hour',
        mood: 'confident',
        subject: 'founder in coffee shop',
      },
    );

    expect(diff).toEqual([
      {
        after: 'founder in coffee shop',
        before: 'founder in coffee shop',
        heading: 'SUBJECT',
        key: 'subject',
        status: 'unchanged',
      },
      {
        after: '85mm studio portrait',
        before: 'iPhone 16 Pro, 4K',
        heading: 'CAMERA',
        key: 'camera',
        status: 'changed',
      },
      {
        after: 'golden hour',
        before: 'golden hour',
        heading: 'LIGHTING',
        key: 'lighting',
        status: 'unchanged',
      },
      {
        after: 'confident',
        heading: 'STYLE & MOOD',
        key: 'styleMood',
        status: 'added',
      },
    ]);
  });
});

describe('renderModelWirePrompt', () => {
  it('compiles image prompts to clean header-free prose and strips intent', () => {
    const compiled = renderModelWirePrompt({
      action: 'pausing mid-sip with a relaxed expression',
      assetType: 'image',
      avoid: ['watermarks', 'extra fingers'],
      camera: 'close-up eye-level candid framing',
      intent: 'Instagram product launch ad creative',
      lens: 'iPhone 16 Pro, 4K',
      lighting: 'golden hour side sunlight with soft natural shadows',
      mood: 'warm and authentic',
      scene: 'sunlit minimalist coffee shop with warm oak table',
      style: 'editorial documentary photography',
      subject: 'startup founder holding a ceramic espresso cup',
      theme: 'black, white, and muted orange',
    });

    expect(compiled.prompt).toBe(
      'Startup founder holding a ceramic espresso cup pausing mid-sip with a relaxed expression. Sunlit minimalist coffee shop with warm oak table. Close-up eye-level candid framing, iPhone 16 Pro, 4K. Golden hour side sunlight with soft natural shadows. Editorial documentary photography, warm and authentic mood. Color palette of black, white, and muted orange.',
    );
    expect(compiled.prompt).not.toContain('Instagram');
    expect(compiled.prompt).not.toMatch(
      /\b(INTENT|SUBJECT|SCENE|CAMERA|LIGHTING|STYLE|MOOD|AVOID)\b/,
    );
    expect(compiled.prompt).not.toMatch(/[<>{}]/);
    expect(compiled.negativePrompt).toBe('watermarks, extra fingers');
    expect(compiled.omittedSlots).toEqual([
      { reason: 'non_visual_metadata', slot: 'intent' },
    ]);
  });

  it('leads a video wire prompt with layout and camera, then states scale, constraints and continuity', () => {
    const compiled = renderModelWirePrompt({
      assetType: 'video',
      camera: 'wide shot from behind the near player',
      cameraMovement: 'slow push in',
      constraints: 'Exactly one ball and it stays on its side until struck.',
      continuity: 'Same court and players as the start frame.',
      layout:
        'Vincent is on the far side of the net, the opponent on the near side.',
      lighting: 'floodlights',
      scale: 'The racket is 68 cm long, about hip height on the player.',
      subject: 'Two padel players',
    });
    expect(compiled.prompt.startsWith('Vincent is on the far side')).toBe(true);
    expect(compiled.prompt.indexOf('wide shot')).toBeLessThan(
      compiled.prompt.indexOf('Two padel players'),
    );
    expect(compiled.prompt.indexOf('slow push in')).toBeLessThan(
      compiled.prompt.indexOf('Two padel players'),
    );
    expect(compiled.usedSlots).toEqual(
      expect.arrayContaining([
        'layout',
        'camera',
        'cameraMovement',
        'scale',
        'constraints',
        'continuity',
      ]),
    );
    expect(compiled.prompt).toContain('The racket is 68 cm long');
    expect(compiled.prompt).toContain('Exactly one ball');
    // No headers or tags leak into the wire text.
    expect(compiled.prompt).not.toMatch(/LAYOUT|SCALE|CONSTRAINTS|<|\{/);
  });

  it('keeps scene facts in order after the scene for an image and renders them in the human view', () => {
    const image = {
      assetType: 'image' as const,
      layout: 'The dog sits on the left of the sofa.',
      scale: 'The dog is 34 cm tall seated, about knee height on an adult.',
      scene: 'A living room',
      subject: 'A small dog',
    };
    const compiled = renderModelWirePrompt(image);
    expect(compiled.prompt).toBe(
      'A small dog. A living room. The dog sits on the left of the sofa. The dog is 34 cm tall seated, about knee height on an adult.',
    );
    const human = renderHumanStructuredPrompt(image);
    expect(human.sections.map((section) => section.heading)).toEqual([
      'SUBJECT',
      'SCENE',
      'LAYOUT',
      'SCALE',
    ]);
  });

  it('drops audio and negative prompt cleanly when the video model does not support them', () => {
    const silent = renderModelWirePrompt(
      {
        action: 'walks into the studio and opens a laptop',
        assetType: 'video',
        avoid: ['shaky blur'],
        camera: 'medium tracking shot',
        cameraMovement: 'smooth lateral dolly-in',
        intent: 'Founder intro clip for homepage',
        lighting: 'soft diffused window light',
        sounds: ['footsteps on concrete', 'laptop click'],
        speech: 'Let us ship it.',
        subject: 'startup founder',
      },
      { hasAudio: false, supportsNegativePrompt: false },
    );

    expect(silent.prompt).not.toContain('footsteps');
    expect(silent.prompt).not.toContain('Let us ship it');
    expect(silent.prompt).not.toContain('homepage');
    expect(silent.prompt).not.toContain('shaky blur');
    expect(silent.negativePrompt).toBeUndefined();
    expect(silent.omittedSlots).toEqual([
      { reason: 'non_visual_metadata', slot: 'intent' },
      { reason: 'model_has_no_audio', slot: 'sounds' },
      { reason: 'model_has_no_audio', slot: 'speech' },
      { reason: 'model_has_no_negative_prompt', slot: 'avoid' },
    ]);

    const audible = renderModelWirePrompt(
      {
        action: 'walks into the studio and opens a laptop',
        assetType: 'video',
        sounds: ['footsteps on concrete'],
        speech: 'Let us ship it.',
        subject: 'startup founder',
      },
      { hasAudio: true },
    );
    expect(audible.prompt).toContain('Ambient audio of footsteps on concrete.');
    expect(audible.prompt).toContain(
      'The subject speaks the line "Let us ship it.".',
    );
  });

  it('compiles music prompts into clean natural music prose without intent', () => {
    const compiled = renderModelWirePrompt(
      {
        assetType: 'music',
        avoid: ['harsh distortion'],
        genre: 'modern indie electronic',
        instruments: ['warm analog synths', 'crisp electronic drums'],
        intent: 'SaaS launch trailer background music',
        mood: 'uplifting and confident',
        structure: '4-bar intro building into an energetic chorus hook',
        tempo: '118 BPM',
        vocals: 'Instrumental only',
      },
      { supportsNegativePrompt: false },
    );

    expect(compiled.prompt).toBe(
      'Modern indie electronic, uplifting and confident mood, 118 BPM. Featuring warm analog synths, crisp electronic drums. 4-bar intro building into an energetic chorus hook. Instrumental only.',
    );
    expect(compiled.prompt).not.toContain('SaaS launch trailer');
    expect(compiled.negativePrompt).toBeUndefined();
    expect(compiled.omittedSlots).toEqual([
      { reason: 'non_audio_metadata', slot: 'intent' },
      { reason: 'model_has_no_negative_prompt', slot: 'avoid' },
    ]);
  });

  it('keeps voice script byte-for-byte verbatim and maps pacing to numeric speed', () => {
    const rawScript = 'Hello, world.\n\nShip faster — without the noise.';
    const compiled = renderModelWirePrompt({
      assetType: 'voice',
      delivery: 'warm, conversational',
      emphasis: ['faster'],
      intent: 'Hero demo voiceover',
      isVerbatim: true,
      pacing: 'energetic 1.15x',
      script: rawScript,
    });

    expect(compiled.prompt).toBe(rawScript);
    expect(compiled.voiceSettings).toEqual({
      delivery: 'warm, conversational',
      pacing: 'energetic 1.15x',
      speed: 1.15,
    });
    expect(compiled.omittedSlots).toEqual([
      { reason: 'non_speech_metadata', slot: 'intent' },
      {
        reason: 'provider_does_not_support_expression_tags',
        slot: 'emphasis',
      },
    ]);
  });

  it('projects image and video canonical prompts to legacy Prompt DB slots', () => {
    const slots = toLegacyStructuredPromptSlots({
      action: 'walking through rain',
      assetType: 'video',
      avoid: ['blur'],
      camera: 'handheld',
      cameraMovement: 'slow-push-in',
      intent: 'Teaser',
      lens: '35mm',
      lighting: 'neon-glow',
      mood: 'melancholy',
      scene: 'night market',
      sounds: ['rain'],
      speech: 'Move.',
      style: 'cinematic',
      subject: 'a courier',
    });

    expect(slots).toEqual({
      action: 'walking through rain',
      avoid: ['blur'],
      camera: 'handheld',
      cameraMovement: 'slow push in',
      lens: '35mm',
      lighting: 'neon glow',
      mood: 'melancholy',
      scene: 'night market',
      sounds: ['rain'],
      speech: 'Move.',
      style: 'cinematic',
      subject: 'a courier',
    });
  });

  it('never leaks XML, braces, or intent text into visual/music wire output (property)', () => {
    const dirtyText = fc.string({ maxLength: 80 });
    fc.assert(
      fc.property(
        dirtyText,
        dirtyText,
        dirtyText,
        dirtyText,
        (subject, scene, camera, intent) => {
          const compiled = renderModelWirePrompt({
            assetType: 'image',
            camera,
            intent: `SECRET_INTENT_MARKER_${intent}`,
            scene,
            subject,
          });
          expect(compiled.prompt).not.toMatch(/[<>{}`]/);
          expect(compiled.prompt).not.toContain('SECRET_INTENT_MARKER_');
        },
      ),
    );
  });

  it('preserves voice script verbatim for any non-empty script under the char limit (property)', () => {
    fc.assert(
      fc.property(
        fc
          .string({ maxLength: 300, minLength: 1 })
          .filter((s) => s.trim().length > 0),
        (script) => {
          const normalized = normalizeCanonicalStructuredPrompt({
            assetType: 'voice',
            isVerbatim: true,
            script,
          });
          const compiled = renderModelWirePrompt(normalized);
          expect(compiled.prompt).toBe(script);
        },
      ),
    );
  });
});
