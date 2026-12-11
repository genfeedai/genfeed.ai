import { parseOpenRouterCatalog } from '@workers/crons/provider-catalog-watcher/openrouter-catalog.util';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-11T09:00:00.000Z');
const DAY = 86_400;
const createdDaysAgo = (days: number) => NOW.getTime() / 1000 - days * DAY;

function listed(overrides: Record<string, unknown> = {}) {
  return {
    architecture: { output_modalities: ['text'] },
    created: createdDaysAgo(3),
    description: 'A new text model.',
    id: 'acme/model-9',
    name: 'Acme: Model 9',
    pricing: { completion: '0.000004', prompt: '0.000001' },
    ...overrides,
  };
}

describe('parseOpenRouterCatalog', () => {
  it('reads a newly listed text model with its token rates per million', () => {
    const [entry] = parseOpenRouterCatalog({ data: [listed()] }, NOW);

    expect(entry).toMatchObject({
      endpoint: 'acme/model-9',
      inputUsdPerMillion: 1,
      label: 'Model 9',
      outputUsdPerMillion: 4,
    });
  });

  it('skips what is not a callable new text model', () => {
    const payload = {
      data: [
        listed({ id: 'acme/old', created: createdDaysAgo(90) }),
        listed({ id: 'acme/model-9:free' }),
        listed({ id: 'openrouter/auto' }),
        listed({
          id: 'acme/image',
          architecture: { output_modalities: ['image', 'text'] },
        }),
        listed({ id: 'acme/expired', expiration_date: '2026-12-01' }),
        { id: 'broken' },
      ],
    };

    expect(parseOpenRouterCatalog(payload, NOW)).toEqual([]);
  });

  it('keeps a model whose price depends on the request, with no stated rate', () => {
    const [entry] = parseOpenRouterCatalog(
      { data: [listed({ pricing: { completion: '-1', prompt: '-1' } })] },
      NOW,
    );

    expect(entry.inputUsdPerMillion).toBeNull();
    expect(entry.outputUsdPerMillion).toBeNull();
  });

  it('reads an unexpected payload as an empty list', () => {
    expect(parseOpenRouterCatalog({ error: 'x' }, NOW)).toEqual([]);
    expect(parseOpenRouterCatalog(null, NOW)).toEqual([]);
  });
});
