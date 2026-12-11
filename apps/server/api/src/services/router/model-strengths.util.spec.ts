import {
  deriveModelStrengths,
  type ModelStrengthSource,
  normalizeModelStrengths,
  resolveModelStrengths,
} from '@api/services/router/model-strengths.util';

function source(overrides: Partial<ModelStrengthSource>): ModelStrengthSource {
  return {
    capabilities: [],
    category: 'image',
    description: null,
    label: 'Model',
    operatorOverriddenFields: [],
    providerInputSchema: null,
    recommendedFor: [],
    supportsFeatures: [],
    ...overrides,
  } as ModelStrengthSource;
}

describe('deriveModelStrengths', () => {
  it('reads strengths from what the provider says about the model', () => {
    expect(
      deriveModelStrengths(
        source({
          description:
            'A photorealistic model for product shots with legible text',
        }),
      ),
    ).toEqual(['photorealistic', 'product', 'text-rendering']);
  });

  it('reads the provider schema title, description and prompt help', () => {
    expect(
      deriveModelStrengths(
        source({
          providerInputSchema: {
            description: 'Anime illustration generator',
            properties: {
              prompt: { description: 'A cinematic scene to render' },
            },
            title: 'Input',
          },
        }),
      ),
    ).toEqual(['cinematic', 'artistic']);
  });

  it('treats a style control in the schema as artistic range', () => {
    expect(
      deriveModelStrengths(
        source({
          providerInputSchema: {
            properties: { prompt: {}, style_preset: {} },
          },
        }),
      ),
    ).toEqual(['artistic']);
  });

  it('counts hand-listed capabilities, including stylized as artistic', () => {
    expect(
      deriveModelStrengths(
        source({
          capabilities: ['stylized'],
          supportsFeatures: ['landscape'],
        }),
      ),
    ).toEqual(['landscape', 'artistic']);
  });

  it('derives nothing for a model that makes no pictures or footage', () => {
    expect(
      deriveModelStrengths(
        source({
          category: 'text',
          description: 'Great at portrait photography captions',
        }),
      ),
    ).toEqual([]);
  });

  it('has nothing to say about a model with no metadata', () => {
    expect(deriveModelStrengths(source({}))).toEqual([]);
  });

  it('does not match inside longer words', () => {
    expect(
      deriveModelStrengths(source({ description: 'Interfaces and surfaces' })),
    ).toEqual([]);
  });
});

describe('resolveModelStrengths', () => {
  it('adds derived strengths to a listed one', () => {
    expect(
      resolveModelStrengths(
        source({
          description: 'Great for landscape scenery',
          recommendedFor: ['sunset'],
        }),
      ),
    ).toEqual(['sunset', 'landscape']);
  });

  it('uses only the operator list once the operator owns it', () => {
    expect(
      resolveModelStrengths(
        source({
          description: 'Great for landscape scenery',
          operatorOverriddenFields: ['recommendedFor'],
          recommendedFor: ['portrait'],
        }),
      ),
    ).toEqual(['portrait']);
  });

  it('lets an operator clear every strength', () => {
    expect(
      resolveModelStrengths(
        source({
          description: 'Great for landscape scenery',
          operatorOverriddenFields: ['recommendedFor'],
          recommendedFor: [],
        }),
      ),
    ).toEqual([]);
  });
});

describe('normalizeModelStrengths', () => {
  it('keeps only the vocabulary, in its order, once each', () => {
    expect(
      normalizeModelStrengths(['product', 'nonsense', 'artistic', 'product']),
    ).toEqual(['artistic', 'product']);
  });
});
