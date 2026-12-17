import { ClipperProjectsService } from '@api/collections/clipper-projects/clipper-projects.service';
import type { ClipperProjectDocument } from '@api/collections/clipper-projects/schemas/clipper-project.schema';
import { ClipperResultsService } from '@api/collections/clipper-results/clipper-results.service';
import { VideoStitchService } from '@api/services/video-stitch/video-stitch.service';
import { VideoTransition } from '@genfeedai/contracts';
import { planPodcastRecap } from '@genfeedai/workflows/contracts';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

@Traced()
@Injectable()
export class PodcastRecapService {
  constructor(
    private readonly projects: ClipperProjectsService,
    private readonly results: ClipperResultsService,
    private readonly stitcher: VideoStitchService,
  ) {}

  async queueIfReady(project: ClipperProjectDocument) {
    const {
      brandId,
      id,
      organizationId,
      podcastHighlightIds,
      recapIngredientId,
    } = project;
    if (
      !brandId ||
      recapIngredientId ||
      !podcastHighlightIds?.length ||
      project.settings?.preset !== 'podcast' ||
      project.settings.mode !== 'raw-cut' ||
      project.status !== 'completed' ||
      project.isDeleted
    )
      return;

    const selected =
      project.highlights?.filter((h) => podcastHighlightIds.includes(h.id)) ??
      [];
    if (selected.length !== podcastHighlightIds.length) return;
    const { chapters } = planPodcastRecap(selected);
    if (!chapters.length) return;

    // Completion callbacks may race the creation of later results. Never
    // assemble a partial recap, even if every result so far has settled.
    const results = await this.results.findByProject(id, organizationId);
    if (
      results.length !== selected.length ||
      results.some(
        (r) =>
          r.status !== 'completed' || r.mode !== 'raw-cut' || !r.ingredientId,
      )
    )
      return;
    const clipIds: string[] = [];
    for (const chapter of chapters) {
      const clip = results.find(
        (r) => r.startTime === chapter.start && r.endTime === chapter.end,
      );
      if (!clip?.ingredientId) return;
      clipIds.push(clip.ingredientId);
    }
    const userId = results[0]?.userId;
    if (!userId) return;
    const handle = await this.stitcher.stitch({
      brandId,
      callerKind: 'workflow',
      clipIds,
      idempotencyKey: `podcast-recap:${id}`,
      mode: 'finalize',
      organizationId,
      output: { height: 1920, resize: 'per_clip', width: 1080 },
      providerData: { clipperProjectId: id },
      settings: {
        isCaptionsEnabled: false,
        isEndCardEnabled: false,
        transition: VideoTransition.NONE,
      },
      userId,
    });
    if (handle.state === 'processing')
      void this.stitcher.trackInBackground(handle);
    await this.projects.patch(
      id,
      { recapIngredientId: handle.outputId },
      [],
      organizationId,
    );
  }
}
