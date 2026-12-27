import { describe, expect, it } from 'vitest';
import { buildMusicBrandSound } from '../src/contracts';
import {
  buildMediaEnhancerBrief,
  buildMediaPromptFromHarness,
  describeHexColor,
  isVisualContentKind,
  selectMediaKnowledgeSources,
} from '../src/media-prompt';
import type { ContentHarnessBrief } from '../src/types';

function brief(
  partial: Partial<ContentHarnessBrief> & Pick<ContentHarnessBrief, 'metadata'>,
): ContentHarnessBrief {
  return {
    appliedPacks: ['core-baseline'],
    evaluationCriteria: [],
    guardrails: [],
    packs: ['core-baseline'],
    providerHints: [],
    sources: [],
    styleDirectives: [],
    systemDirectives: [],
    ...partial,
  };
}

describe('buildMediaPromptFromHarness', () => {
  it('returns the user prompt when no brief is provided', () => {
    expect(buildMediaPromptFromHarness('neon skyline', null)).toBe(
      'neon skyline',
    );
  });

  it('folds a short brand look into visual prompts and leaves copy voice out', () => {
    const result = buildMediaPromptFromHarness(
      'product on marble table',
      brief({
        guardrails: [
          'Do not sound like: generic AI SaaS landing page copy.',
          'Never show competitor logos.',
          'Never claim: 100% accurate.',
        ],
        metadata: {
          brandName: 'genfeed.ai',
          contentType: 'image',
          objective: 'awareness',
        },
        sources: [
          {
            content: 'Ship the OS, not another wrapper.',
            id: 'ex-1',
            kind: 'brand_example',
          },
        ],
        styleDirectives: [
          'Primary color: #000000',
          'Background color: transparent',
          'Font family: MONTSERRAT_REGULAR',
          'Voice tone: Keep paragraphs short or absent.',
          'Prefer distinctive brand-native visuals over generic stock or template looks.',
        ],
        systemDirectives: [
          'Write as genfeed.ai.',
          'Core beliefs: Write with compressed operator cadence: BAM BAM BAM.',
        ],
      }),
      { subjectLock: 'This brand is software. Depict the person.' },
    );

    expect(result).toBe(
      [
        'product on marble table',
        '',
        'Brand palette: black. Brand look: Never show competitor logos. This brand is software. Depict the person.',
      ].join('\n'),
    );
    expect(result).not.toMatch(/BAM|Write as|harness|Voice tone|wrapper/);
  });

  it('keeps the generic brand harness for non-visual kinds', () => {
    const result = buildMediaPromptFromHarness(
      'launch note',
      brief({
        guardrails: ['Avoid hype.'],
        metadata: {
          contentType: 'post',
          objective: 'awareness',
        },
        sources: [
          {
            content: 'Ship the OS, not another wrapper.',
            id: 'ex-1',
            kind: 'brand_example',
          },
        ],
        styleDirectives: ['Prefer premium product-led visuals.'],
        systemDirectives: ['Write as genfeed.ai.'],
      }),
    );

    expect(result.startsWith('launch note')).toBe(true);
    expect(result).toContain('Write as genfeed.ai.');
    expect(result).toContain('Avoid hype.');
    expect(result).toContain('[brand_example]');
  });

  it('marks image, video, ad-creative, and ugc as visual kinds', () => {
    expect(isVisualContentKind('image')).toBe(true);
    expect(isVisualContentKind('video')).toBe(true);
    expect(isVisualContentKind('ad-creative')).toBe(true);
    expect(isVisualContentKind('ugc')).toBe(true);
    expect(isVisualContentKind('post')).toBe(false);
  });
});

describe('video brand look', () => {
  const videoBrief = brief({
    guardrails: [
      'When confidence in brand fidelity is low, prefer narrower claims over invented certainty.',
      'Never show competitor logos.',
    ],
    metadata: {
      brandName: 'genfeed.ai',
      contentType: 'video',
      objective: 'awareness',
    },
    styleDirectives: [
      'Primary color: #000000',
      'Secondary color: #FFFFFF',
      'Background color: transparent',
      'Font family: MONTSERRAT_REGULAR',
      'Prefer distinctive brand-native visuals over generic stock or template looks.',
      'Lead with a strong first-frame / first-three-seconds hook.',
    ],
    systemDirectives: [
      'Use this approved Brand OS as the authoritative brand identity.',
    ],
  });

  it('names the palette in words and drops hex codes, type and policy text', () => {
    const result = buildMediaPromptFromHarness(
      'Founder at a desk',
      videoBrief,
      {
        subjectLock: 'This brand is software. Depict the person.',
      },
    );

    expect(result).toBe(
      [
        'Founder at a desk',
        '',
        'Brand palette: black and white. Brand look: Never show competitor logos.',
      ].join('\n'),
    );
    expect(result).not.toMatch(
      /#|Font|Montserrat|confidence|distinctive|software/i,
    );
  });

  it('keeps only constraints when the wording is kept', () => {
    expect(
      buildMediaPromptFromHarness('Founder at a desk', videoBrief, {
        isWordingKept: true,
        subjectLock: 'This brand is software. Depict the person.',
      }),
    ).toBe(
      'Founder at a desk\n\nBrand constraints: Never show competitor logos.',
    );
  });

  it('keeps the subject lock and cited facts on a still whose wording is kept', () => {
    expect(
      buildMediaPromptFromHarness(
        'Founder at a desk',
        brief({
          metadata: { contentType: 'image', objective: 'awareness' },
          sources: [
            {
              content: 'The mascot is a teal heron',
              id: 'fact-1',
              kind: 'brand_voice',
              metadata: { citation: { sourceId: 'source-1' } },
            },
          ],
          visualDirections: ['Moody film grain.'],
        }),
        { isWordingKept: true, subjectLock: 'This brand is software.' },
      ),
    ).toBe(
      'Founder at a desk\n\nBrand facts: The mascot is a teal heron. This brand is software.',
    );
  });

  it.each([false, true])(
    'drops copy rules a video model cannot use (wording kept: %s)',
    (isWordingKept) => {
      expect(
        buildMediaPromptFromHarness(
          'Founder at a desk',
          brief({
            guardrails: [
              'Less swearing',
              'No F-bombs',
              'Line break after each sentence',
              'No emojis or hashtags',
            ],
            metadata: { contentType: 'video', objective: 'awareness' },
          }),
          { isWordingKept },
        ),
      ).toBe('Founder at a desk');
    },
  );

  it('returns the prompt alone when the brand has no usable look', () => {
    expect(
      buildMediaPromptFromHarness(
        'Founder at a desk',
        brief({ metadata: { contentType: 'video', objective: 'awareness' } }),
      ),
    ).toBe('Founder at a desk');
  });

  it('describes hex colors as plain color words', () => {
    expect(describeHexColor('#000')).toBe('black');
    expect(describeHexColor('#ffffff')).toBe('white');
    expect(describeHexColor('#ff0000')).toBe('red');
    expect(describeHexColor('#1d4ed8')).toBe('blue');
    expect(describeHexColor('#808080')).toBe('gray');
    expect(describeHexColor('transparent')).toBeUndefined();
  });
});

describe('media prompt Knowledge', () => {
  const citation = {
    kind: 'TEXT',
    purpose: 'BRAND_TRUTH',
    sourceId: 'source-1',
    title: 'Brand facts',
    version: 2,
    versionId: 'version-2',
  };
  const knowledgeBrief = brief({
    metadata: { contentType: 'image', objective: 'awareness' },
    sources: [
      {
        content: 'Our mascot is a teal heron named Pim.',
        id: 'knowledge-1',
        kind: 'brand_voice',
        metadata: { citation, relevance: 0.55 },
      },
      {
        content: 'Ship the OS, not another wrapper.',
        id: 'ex-1',
        kind: 'brand_example',
      },
    ],
  });

  it('folds cited Knowledge of every purpose into the prompt once', () => {
    const result = buildMediaPromptFromHarness('mascot poster', knowledgeBrief);

    expect(result).toContain(
      'Brand facts: Our mascot is a teal heron named Pim.',
    );
    expect(result.match(/teal heron/g)).toHaveLength(1);
    expect(result).not.toContain('Ship the OS');
  });

  it('ends a long cited fact on its last complete sentence', () => {
    const first = 'Genfeed makes video, images and posts from one brand.';
    const [selected] = selectMediaKnowledgeSources(
      brief({
        metadata: { contentType: 'image', objective: 'awareness' },
        sources: [
          {
            content: `${first} Customers work from the agent ${'they use '.repeat(40)}.`,
            id: 'knowledge-long',
            kind: 'brand_voice',
            metadata: { citation },
          },
        ],
      }),
    );

    expect(selected?.content).toBe(first);
  });

  it('selects only cited sources, bounded and trimmed as prompted', () => {
    const long = 'x'.repeat(400);
    const selected = selectMediaKnowledgeSources(
      brief({
        metadata: { contentType: 'image', objective: 'awareness' },
        sources: Array.from({ length: 6 }, (_, index) => ({
          content: long,
          id: `knowledge-${index}`,
          kind: 'brand_example' as const,
          metadata: { citation },
        })),
      }),
    );

    expect(selected).toHaveLength(4);
    expect(selected[0]?.content).toHaveLength(300);
    expect(selectMediaKnowledgeSources(knowledgeBrief)).toEqual([
      expect.objectContaining({ id: 'knowledge-1' }),
    ]);
  });
});

describe('buildMusicBrandSound', () => {
  const metadata = { contentType: 'music', objective: 'awareness' } as const;

  it('keeps only how the brand sounds', () => {
    const sound = buildMusicBrandSound(
      brief({
        guardrails: ['Do not sound like: a corporate jingle.'],
        metadata: { ...metadata, brandName: 'Acme' },
        sources: [
          {
            content: 'Acme was founded in 1999.',
            id: 'fact',
            kind: 'brand_voice',
            metadata: { citation: { sourceId: 'knowledge' } },
          },
          { content: 'Buy now!', id: 'copy', kind: 'performance_winner' },
        ],
        styleDirectives: [
          'Tone: warm and analog.',
          'Expression style: short punchy sentences.',
          'Audience: Creators.',
          'Values: honesty.',
          'Messaging pillars: speed, trust.',
          'Tone: Warm and analog.',
        ],
        systemDirectives: [
          'Prompt guidelines: Brand: Acme.\nOrganization: Acme.\nVinyl crackle under soft drums. Write in active verbs. Never use emojis. Avoid synths.',
        ],
      }),
    );

    expect(sound).toBe(
      'Tone: warm and analog. Vinyl crackle under soft drums.',
    );
  });

  it('is empty for a brand that says nothing about sound', () => {
    expect(buildMusicBrandSound(brief({ metadata }))).toBe('');
  });

  it('stays short and never cuts a sentence', () => {
    const sound = buildMusicBrandSound(
      brief({
        metadata,
        styleDirectives: Array.from(
          { length: 40 },
          (_, index) => `Layer ${index} of slow tape strings`,
        ),
      }),
    );

    expect(sound.length).toBeLessThanOrEqual(400);
    expect(sound).toMatch(/^Layer 0 .*strings\.$/);
  });
});

describe('buildMediaEnhancerBrief', () => {
  const metadata = {
    contentType: 'video',
    objective: 'awareness',
  } as const;

  it('returns an empty string without a brief or a visual cue', () => {
    expect(buildMediaEnhancerBrief(null)).toBe('');
    expect(
      buildMediaEnhancerBrief(
        brief({ metadata, systemDirectives: ['Voice tone: playful.'] }),
      ),
    ).toBe('');
  });

  it('lists the palette in colour words, the look and the avoid rules, without voice, hex codes or fonts', () => {
    expect(
      buildMediaEnhancerBrief(
        brief({
          guardrails: ['Never show competitor logos.', 'Never write: hype.'],
          metadata,
          styleDirectives: [
            'Primary color: #000000',
            'Accent color: #ff0000',
            'Font family: MONTSERRAT_REGULAR',
            'Soft natural light.',
          ],
          systemDirectives: [
            'Voice tone: playful.',
            'Prompt guidelines: Prefer active verbs.',
          ],
        }),
      ),
    ).toBe(
      [
        'Brand brief for this media (let it shape the look of the scene; never quote it or render it as text):',
        'Palette: black and red.',
        'Look:\n- Soft natural light.',
        'Avoid:\n- Never show competitor logos.',
      ].join('\n'),
    );
  });

  it('adds how the brand moves for video, before the avoid rules', () => {
    expect(
      buildMediaEnhancerBrief(
        brief({
          guardrails: ['Never show competitor logos.'],
          metadata,
          styleDirectives: ['Soft natural light.'],
        }),
        {
          motionStyle: { notes: 'Slow push-ins only.', style: 'cinematic' },
          pacing: { averageShotSeconds: 3, tempo: 'slow' },
          shotRules: [{ text: 'Open on the product.' }],
        },
      ),
    ).toBe(
      [
        'Brand brief for this media (let it shape the look of the scene; never quote it or render it as text):',
        'Look:\n- Soft natural light.',
        'Motion: cinematic. Slow push-ins only.\nPacing: slow, about 3 seconds per shot.\nShots:\n- Open on the product.',
        'Avoid:\n- Never show competitor logos.',
      ].join('\n'),
    );
  });

  it('keeps the video rules out of an image brief', () => {
    expect(
      buildMediaEnhancerBrief(
        brief({
          metadata: { contentType: 'image', objective: 'awareness' },
          styleDirectives: ['Soft natural light.'],
        }),
        {
          pacing: { tempo: 'fast' },
          shotRules: [{ text: 'Open on the product.' }],
        },
      ),
    ).toBe(
      [
        'Brand brief for this media (let it shape the look of the scene; never quote it or render it as text):',
        'Look:\n- Soft natural light.',
      ].join('\n'),
    );
  });

  it('caps the shot rules and trims long notes', () => {
    const result = buildMediaEnhancerBrief(brief({ metadata }), {
      motionStyle: { notes: 'n'.repeat(300), style: 'kinetic' },
      shotRules: ['a', 'b', 'c', 'd', 'e'].map((text) => ({ text })),
    });
    expect(result).toContain(`Motion: kinetic. ${'n'.repeat(199)}…`);
    expect(result).toContain('- d');
    expect(result).not.toContain('- e');
  });

  it('leaves music to its own sound guidance', () => {
    expect(
      buildMediaEnhancerBrief(
        brief({
          metadata: { contentType: 'music', objective: 'awareness' },
          styleDirectives: ['Soft natural light.'],
        }),
      ),
    ).toBe('');
  });
});

describe('visual direction', () => {
  const direction = [
    'Reinterpret classic paintings in oil.',
    'Write the mark into the scene, never beside it.',
    'Monochrome, grain, no gloss',
  ];

  it('leads the image look and survives a copy word in one sentence', () => {
    const result = buildMediaPromptFromHarness(
      'a quiet harbour',
      brief({
        metadata: { contentType: 'image', objective: 'awareness' },
        styleDirectives: ['Primary color: #0A0A0A'],
        visualDirections: direction,
      }),
    );

    expect(result).toBe(
      [
        'a quiet harbour',
        '',
        'Brand palette: black. Brand look: Reinterpret classic paintings in oil. Write the mark into the scene, never beside it. Monochrome, grain, no gloss.',
      ].join('\n'),
    );
  });

  it('words the typed palette, primary first, and never prints a hex code or a font', () => {
    const result = buildMediaPromptFromHarness(
      'a quiet harbour',
      brief({
        metadata: { contentType: 'image', objective: 'awareness' },
        palette: [
          { hex: '#0A0A0A', usage: 'Primary' },
          { hex: '#FFFFFF', usage: 'Background' },
          { hex: '#1D4ED8', usage: 'Sea blue: water and sky' },
          { hex: '#000000', usage: 'Ink' },
        ],
        styleDirectives: [
          'Primary color: #0A0A0A',
          'Font family: MONTSERRAT_BLACK',
        ],
        visualDirections: ['Monochrome, grain, no gloss'],
      }),
    );

    expect(result).toBe(
      [
        'a quiet harbour',
        '',
        'Brand palette: black, white and blue. Brand look: Monochrome, grain, no gloss.',
      ].join('\n'),
    );
    expect(result).not.toMatch(/#[0-9a-f]{6}|Montserrat/i);
  });

  it('caps the palette at five colour words', () => {
    const result = buildMediaPromptFromHarness(
      'a quiet harbour',
      brief({
        metadata: { contentType: 'video', objective: 'awareness' },
        palette: [
          '#FF0000',
          '#FFA500',
          '#FFFF00',
          '#00FF00',
          '#0000FF',
          '#800080',
          '#FFC0CB',
        ].map((hex) => ({ hex })),
      }),
    );

    expect(result).toContain(
      'Brand palette: red, orange, yellow, green and blue.',
    );
    expect(result).not.toMatch(/purple|pink/);
  });

  it('reaches a video prompt in plain words', () => {
    const result = buildMediaPromptFromHarness(
      'slow pan over a harbour',
      brief({
        metadata: { contentType: 'video', objective: 'awareness' },
        styleDirectives: ['Primary color: #000000'],
        visualDirections: ['Monochrome, grain, no gloss'],
      }),
    );

    expect(result).toBe(
      'slow pan over a harbour\n\nBrand palette: black. Brand look: Monochrome, grain, no gloss.',
    );
  });

  it('is part of the enhancer look, before generic style lines', () => {
    const result = buildMediaEnhancerBrief(
      brief({
        metadata: { contentType: 'image', objective: 'awareness' },
        styleDirectives: ['Prefer soft shadows'],
        visualDirections: ['Oil painting, monochrome'],
      }),
    );

    expect(result).toContain(
      'Look:\n- Oil painting, monochrome.\n- Prefer soft shadows.',
    );
  });

  it('is never folded into the generic suffix of a copy brief', () => {
    const result = buildMediaPromptFromHarness(
      'write a post',
      brief({
        metadata: { contentType: 'post', objective: 'awareness' },
        visualDirections: ['Oil painting, monochrome'],
      }),
    );

    expect(result).not.toContain('Oil painting');
  });
});
