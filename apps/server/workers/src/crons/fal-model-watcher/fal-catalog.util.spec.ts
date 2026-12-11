import { ModelCategory } from '@genfeedai/contracts';
import { parseFalCatalog } from '@workers/crons/fal-model-watcher/fal-catalog.util';
import type { IFalModel } from '@workers/interfaces/model-discovery.interface';

const NOW = new Date('2026-12-11T12:00:00.000Z');

const model = (
  endpoint: string,
  category: string,
  updatedAt = '2026-12-10T12:00:00.000Z',
  status = 'active',
): IFalModel => ({
  endpoint_id: endpoint,
  metadata: { category, status, updated_at: updatedAt },
});

describe('parseFalCatalog', () => {
  it('maps each supported fal category to its registry category', () => {
    const entries = parseFalCatalog(
      [
        model('a/t2i', 'text-to-image'),
        model('a/i2i', 'image-to-image'),
        model('a/t2v', 'text-to-video'),
        model('a/i2v', 'image-to-video'),
        model('a/v2v', 'video-to-video'),
      ],
      NOW,
    );

    expect(entries.map((entry) => [entry.endpoint, entry.category])).toEqual([
      ['a/t2i', ModelCategory.IMAGE],
      ['a/i2i', ModelCategory.IMAGE_EDIT],
      ['a/t2v', ModelCategory.VIDEO],
      ['a/i2v', ModelCategory.VIDEO],
      ['a/v2v', ModelCategory.VIDEO_EDIT],
    ]);
  });

  it('keeps only active endpoints updated within the week, once each', () => {
    const entries = parseFalCatalog(
      [
        model('a/fresh', 'text-to-image'),
        model('a/fresh', 'text-to-image'),
        model('a/stale', 'text-to-image', '2026-11-01T00:00:00.000Z'),
        model('a/retired', 'text-to-image', undefined, 'deprecated'),
        model('a/undated', 'text-to-image', 'not a date'),
        model('a/training', 'training'),
      ],
      NOW,
    );

    expect(entries.map((entry) => entry.endpoint)).toEqual(['a/fresh']);
  });
});
