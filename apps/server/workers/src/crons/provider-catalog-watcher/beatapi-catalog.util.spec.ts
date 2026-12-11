import { parseBeatApiCatalog } from '@workers/crons/provider-catalog-watcher/beatapi-catalog.util';
import { describe, expect, it } from 'vitest';

function listed(overrides: Record<string, unknown> = {}) {
  return {
    availability: 'available',
    id: 'seedance-9',
    input_schema: { properties: { prompt: { type: 'string' } } },
    media_type: 'video',
    name: 'Seedance 9',
    requires_topup: true,
    ...overrides,
  };
}

describe('parseBeatApiCatalog', () => {
  it('reads an available video model with its input schema', () => {
    const [entry] = parseBeatApiCatalog({ data: { data: [listed()] } });

    expect(entry).toMatchObject({
      endpoint: 'seedance-9',
      inputSchema: { properties: { prompt: { type: 'string' } } },
      label: 'Seedance 9',
      requiresTopup: true,
    });
  });

  it('leaves out image and audio models, which the adapter cannot run, and unavailable ones', () => {
    const payload = {
      data: {
        data: [
          listed({ id: 'flux-3.1-image', media_type: 'image' }),
          listed({ id: 'suno-v6', media_type: 'music' }),
          listed({ id: 'gone', availability: 'unavailable' }),
        ],
      },
    };

    expect(parseBeatApiCatalog(payload)).toEqual([]);
  });

  it('reads an unexpected payload as an empty list', () => {
    expect(parseBeatApiCatalog({ data: [] })).toEqual([]);
  });
});
