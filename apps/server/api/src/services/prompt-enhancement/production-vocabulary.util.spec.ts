import {
  alignVocabularyWithSubmission,
  resolveProductionVocabulary,
} from '@api/services/prompt-enhancement/production-vocabulary.util';
import type { GenerationHarnessReceipt } from '@genfeedai/contracts/interfaces';

function termIds(prompt: string): string[] {
  return resolveProductionVocabulary({
    finalPrompt: prompt,
    originalPrompt: prompt,
  }).map(({ termId }) => termId);
}

function receipt(
  overrides: Partial<GenerationHarnessReceipt>,
): GenerationHarnessReceipt {
  return {
    appliedPacks: [],
    brandId: 'brand-1',
    enhancedPrompt: '',
    originalPrompt: '',
    source: 'default',
    status: 'applied',
    ...overrides,
  };
}

describe('resolveProductionVocabulary', () => {
  it('links the plain words a user wrote to the term that replaced them', () => {
    const vocabulary = resolveProductionVocabulary({
      finalPrompt: 'A diner, high-angle shot, low-key light.',
      originalPrompt: 'a diner shot from above, kind of gloomy',
      reported: [
        { heard: 'shot from above', term: 'high-angle shot' },
        { heard: 'kind of gloomy', term: 'low-key' },
      ],
      slotProvenance: { camera: 'enhanced', lighting: 'enhanced' },
      structuredPrompt: {
        assetType: 'image',
        camera: 'high-angle shot',
        lighting: 'low-key light',
        subject: 'A diner',
      },
    });

    expect(vocabulary).toEqual([
      {
        category: 'framing-composition',
        heard: 'shot from above',
        source: 'enhanced',
        term: 'high-angle shot',
        termId: 'high-angle-shot',
      },
      {
        category: 'lighting',
        heard: 'kind of gloomy',
        source: 'enhanced',
        term: 'low-key',
        termId: 'low-key',
      },
    ]);
  });

  it('finds the plain words itself when the enhancer reports none', () => {
    const [entry] = resolveProductionVocabulary({
      finalPrompt: 'Portrait, shallow depth of field.',
      originalPrompt: 'portrait with a blurry background',
      structuredPrompt: {
        assetType: 'image',
        lens: 'shallow depth of field',
        subject: 'Portrait',
      },
    });

    expect(entry?.heard).toBe('blurry background');
  });

  it('drops words the user never wrote and terms the prompt does not hold', () => {
    const vocabulary = resolveProductionVocabulary({
      finalPrompt: 'A cat, Rembrandt lighting.',
      originalPrompt: 'a cat',
      reported: [
        { heard: 'like a painting', term: 'Rembrandt lighting' },
        { heard: 'a cat', term: 'dolly zoom' },
        { heard: 'a cat', term: 'hyper quantum lens' },
      ],
      structuredPrompt: {
        assetType: 'image',
        lighting: 'Rembrandt lighting',
        subject: 'A cat',
      },
    });

    expect(vocabulary).toEqual([
      {
        category: 'lighting',
        source: 'enhanced',
        term: 'Rembrandt lighting',
        termId: 'rembrandt-lighting',
      },
    ]);
  });

  it('keeps a term the user typed as theirs, spelling variants included', () => {
    const vocabulary = resolveProductionVocabulary({
      finalPrompt: 'Teal and orange grade, two closeups.',
      originalPrompt: 'teal and orange grade, two closeups',
      slotProvenance: { camera: 'enhanced' },
      structuredPrompt: {
        assetType: 'image',
        camera: 'two closeups',
        subject: 'x',
      },
    });

    expect(vocabulary.map(({ source, termId }) => [termId, source])).toEqual([
      ['teal-and-orange-grade', 'user'],
      ['close-up', 'user'],
    ]);
  });

  it('credits the brand for a term from a brand slot', () => {
    const [entry] = resolveProductionVocabulary({
      finalPrompt: 'A shoe in pop art.',
      originalPrompt: 'a shoe',
      slotProvenance: { style: 'brand' },
      structuredPrompt: {
        assetType: 'image',
        style: 'pop art',
        subject: 'A shoe',
      },
    });

    expect(entry?.source).toBe('brand');
  });

  it('gives a span to the longest term only', () => {
    expect(termIds('an extreme close-up')).toEqual(['extreme-close-up']);
    expect(termIds('a whip-pan transition')).toEqual(['whip-pan-transition']);
  });

  it('ignores a term the prompt excludes', () => {
    expect(termIds('a car without any lens flare')).toEqual([]);
    expect(termIds('no people, golden hour')).toEqual(['golden-hour']);
  });

  it('reads no evidence from exclusions or speech', () => {
    const vocabulary = resolveProductionVocabulary({
      finalPrompt: 'A host says: "I love film noir". Avoid film grain.',
      originalPrompt: 'a host',
      structuredPrompt: {
        assetType: 'video',
        avoid: ['film grain'],
        speech: 'I love film noir',
        subject: 'A host',
      },
    });

    expect(vocabulary).toEqual([]);
  });

  it('does not take an everyday word for a technique', () => {
    expect(termIds('eggs in a frying pan, sushi roll')).toEqual([]);

    const [move] = resolveProductionVocabulary({
      finalPrompt: 'A street. Slow pan to the right.',
      originalPrompt: 'a street',
      structuredPrompt: {
        assetType: 'video',
        cameraMovement: 'Slow pan to the right',
        subject: 'A street',
      },
    });
    expect(move?.termId).toBe('pan');
  });

  it('puts translations first and stores at most eight terms', () => {
    const style =
      'film noir, golden hour, rim light, bokeh, film grain, deep focus, ' +
      'wide shot, crane shot, montage, high-angle shot';
    const vocabulary = resolveProductionVocabulary({
      finalPrompt: style,
      originalPrompt: 'a city from above',
      structuredPrompt: { assetType: 'image', style, subject: 'a city' },
    });

    expect(vocabulary).toHaveLength(8);
    expect(vocabulary[0]).toMatchObject({
      heard: 'from above',
      termId: 'high-angle-shot',
    });
  });
});

describe('alignVocabularyWithSubmission', () => {
  const highAngle = {
    category: 'framing-composition',
    heard: 'from above',
    source: 'enhanced',
    term: 'high-angle shot',
    termId: 'high-angle-shot',
  } as const;

  it('removes a term the model-specific compile dropped', () => {
    const subject = receipt({
      enhancedPrompt: 'A diner at night.',
      originalPrompt: 'a diner from above',
      vocabulary: [highAngle],
    });
    alignVocabularyWithSubmission(subject);

    expect(subject).not.toHaveProperty('vocabulary');
  });

  it('attributes nothing to a user whose own prompt lacks the words', () => {
    const subject = receipt({
      enhancedPrompt: 'A diner, high-angle shot, film noir.',
      originalPrompt: 'a diner',
      vocabulary: [
        highAngle,
        {
          category: 'film-genre',
          source: 'user',
          term: 'film noir',
          termId: 'film-noir',
        },
      ],
    });
    alignVocabularyWithSubmission(subject);

    const { heard: _heard, ...withoutHeard } = highAngle;
    expect(subject.vocabulary).toEqual([withoutHeard]);
  });
});
