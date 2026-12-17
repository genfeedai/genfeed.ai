import type { ClipperProjectDocument } from '../schemas/clipper-project.schema';
import { PodcastRecapService } from './podcast-recap.service';

describe('PodcastRecapService', () => {
  const project = {
    id: 'p',
    organizationId: 'org',
    brandId: 'brand',
    status: 'completed',
    settings: { preset: 'podcast', mode: 'raw-cut' },
    podcastHighlightIds: ['b', 'a'],
    highlights: [
      { id: 'b', start_time: 50, end_time: 65 },
      { id: 'a', start_time: 5, end_time: 15 },
      { id: 'skipped', start_time: 30, end_time: 40 },
    ],
  } as unknown as ClipperProjectDocument;
  const clips = [
    { startTime: 50, endTime: 65, ingredientId: 'later' },
    { startTime: 5, endTime: 15, ingredientId: 'earlier' },
  ].map((c) => ({
    ...c,
    mode: 'raw-cut',
    userId: 'owner',
    status: 'completed',
  }));
  function setup() {
    const projects = { patch: vi.fn() };
    const results = { findByProject: vi.fn().mockResolvedValue(clips) };
    const stitcher = {
      stitch: vi
        .fn()
        .mockResolvedValue({ state: 'processing', outputId: 'recap' }),
      trackInBackground: vi.fn(),
    };
    const service = new PodcastRecapService(
      projects as never,
      results as never,
      stitcher as never,
    );
    return { projects, results, service, stitcher };
  }
  it('creates a scoped Library recap in review order regardless of virality rank', async () => {
    const { projects, results, service, stitcher } = setup();
    await service.queueIfReady(project);
    expect(results.findByProject).toHaveBeenCalledWith('p', 'org');
    expect(stitcher.stitch).toHaveBeenCalledWith(
      expect.objectContaining({
        brandId: 'brand',
        clipIds: ['earlier', 'later'],
        organizationId: 'org',
        idempotencyKey: 'podcast-recap:p',
        settings: {
          isCaptionsEnabled: false,
          isEndCardEnabled: false,
          transition: 'none',
        },
      }),
    );
    expect(projects.patch).toHaveBeenCalledWith(
      'p',
      { recapIngredientId: 'recap' },
      [],
      'org',
    );
  });
  it('never merges a partial batch, an unlinked clip or an already assembled project', async () => {
    const { service, results, stitcher } = setup();
    results.findByProject
      .mockResolvedValueOnce([clips[0]])
      .mockResolvedValueOnce([clips[0], { ...clips[1], ingredientId: null }]);
    await service.queueIfReady(project);
    await service.queueIfReady(project);
    await service.queueIfReady({ ...project, recapIngredientId: 'existing' });
    expect(stitcher.stitch).not.toHaveBeenCalled();
  });
});
