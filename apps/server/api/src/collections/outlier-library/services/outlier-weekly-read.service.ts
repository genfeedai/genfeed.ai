import { randomUUID } from 'node:crypto';
import {
  OUTLIER_DAILY_READ_SHARE,
  OUTLIER_NICHE_MODEL_DAILY_CAP,
  OUTLIER_READ_CLAIM_LEASE_MS,
  OUTLIER_WEEKLY_READ_CAPS,
} from '@api/collections/outlier-library/outlier-library-weekly-read.constants';
import type { OutlierAnalysisCandidate } from '@api/collections/outlier-library/outlier-video-analysis.types';
import { OutlierCreatorReaderService } from '@api/collections/outlier-library/readers/outlier-creator-reader.service';
import { OutlierBrandNicheService } from '@api/collections/outlier-library/services/outlier-brand-niche.service';
import { OutlierCreatorNicheService } from '@api/collections/outlier-library/services/outlier-creator-niche.service';
import { OutlierCreatorSeedService } from '@api/collections/outlier-library/services/outlier-creator-seed.service';
import { OutlierLibraryService } from '@api/collections/outlier-library/services/outlier-library.service';
import {
  type ClaimedOutlierCreator,
  OutlierReadClaimService,
} from '@api/collections/outlier-library/services/outlier-read-claim.service';
import { OutlierVideoAnalysisService } from '@api/collections/outlier-library/services/outlier-video-analysis.service';
import {
  OUTLIER_LIBRARY_PLATFORMS,
  type OutlierNiche,
} from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

export interface OutlierPlatformReadTotals {
  attempted: number;
  missed: number;
  platform: string;
  read: number;
}

/**
 * The weekly read of tracked creators (#11642). One read per creator per
 * week fills the shared store, so no customer scan pays for a baseline. It
 * runs daily and reads at most a fifth of each platform's weekly cap per run,
 * so a week of runs spreads the spend and a failed day is made up later.
 *
 * Each run starts with the retention sweep (#11644): counts older than 30 days
 * and creators who could not be read twice in a row leave the list first.
 *
 * Creators in a niche some brand is in are read first, so a cap too small for
 * every tracked creator is spent where it is used.
 *
 * An empty or failed read never wipes the last good numbers: `recordRead`
 * changes nothing on a read too thin to know a typical post, and a failure
 * records no read at all. A run where every read of a platform came back
 * empty is logged as an error, because the scraper reports those as succeeded.
 *
 * The videos those reads listed are watched last, under their own weekly limit
 * (#12311).
 */
@Traced()
@Injectable()
export class OutlierWeeklyReadService {
  constructor(
    private readonly claims: OutlierReadClaimService,
    private readonly library: OutlierLibraryService,
    private readonly readers: OutlierCreatorReaderService,
    private readonly seeds: OutlierCreatorSeedService,
    private readonly niches: OutlierCreatorNicheService,
    private readonly brandNiches: OutlierBrandNicheService,
    private readonly videoAnalysis: OutlierVideoAnalysisService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Each claim and each recorded read takes the time when it happens, so a
   * lease never starts in the past however long the earlier reads ran. A test
   * passes `now` to hold the clock still.
   */
  async run(now?: Date): Promise<OutlierPlatformReadTotals[]> {
    const clock = () => now ?? new Date();
    await this.library.enforceRetention(clock());
    await this.seeds.seedFromNicheList();
    await this.seeds.seedFromTrendingVideos();
    const preferredNiches = await this.listBrandNiches();

    const totals: OutlierPlatformReadTotals[] = [];
    const videos: OutlierAnalysisCandidate[] = [];
    for (const platform of OUTLIER_LIBRARY_PLATFORMS) {
      const cap = OUTLIER_WEEKLY_READ_CAPS[platform];
      if (cap <= 0 || !(await this.readers.canRead(platform))) {
        continue;
      }
      const perRun = Math.max(1, Math.ceil(cap / OUTLIER_DAILY_READ_SHARE));
      const total: OutlierPlatformReadTotals = {
        attempted: 0,
        missed: 0,
        platform,
        read: 0,
      };
      const claimId = randomUUID();

      for (let index = 0; index < perRun; index += 1) {
        const creator = await this.claims.claimNext(platform, {
          cap,
          claimId,
          leaseMs: OUTLIER_READ_CLAIM_LEASE_MS,
          now: clock(),
          preferredNiches,
        });
        if (!creator) {
          break;
        }
        total.attempted += 1;
        const isRead = await this.readOne(creator, claimId, clock, videos);
        if (isRead) {
          total.read += 1;
        } else {
          total.missed += 1;
        }
      }

      if (total.attempted > 0 && total.read === 0) {
        this.logger.error('Outlier weekly read came back empty', {
          attempted: total.attempted,
          platform,
        });
      }
      totals.push(total);
    }
    await this.nicheListedCreators(clock);
    await this.logNicheCoverage();
    await this.watchVideos(videos, clock);
    return totals;
  }

  /** The reads are done and stored; a failure here never undoes them. */
  private async watchVideos(
    videos: readonly OutlierAnalysisCandidate[],
    clock: () => Date,
  ): Promise<void> {
    try {
      await this.videoAnalysis.run(videos, clock);
    } catch (error: unknown) {
      this.logger.error('Outlier video analysis run failed', {
        error: error instanceof Error ? error.message : 'unknown',
      });
    }
  }

  /** Without the brand niches the run still reads, oldest attempt first. */
  private async listBrandNiches(): Promise<OutlierNiche[]> {
    try {
      return await this.brandNiches.listNiches();
    } catch (error: unknown) {
      this.logger.warn('Outlier brand niches could not be read', {
        error: error instanceof Error ? error.message : 'unknown',
      });
      return [];
    }
  }

  /** True when the read produced posts that were recorded. */
  private async readOne(
    creator: ClaimedOutlierCreator,
    claimId: string,
    clock: () => Date,
    videos: OutlierAnalysisCandidate[],
  ): Promise<boolean> {
    let isRead = false;
    try {
      const posts = await this.readers.read(creator);
      if (posts.length > 0) {
        await this.library.recordRead(creator.id, posts, clock(), claimId);
        isRead = true;
        videos.push(
          ...posts.map((post) => ({ platform: creator.platform, post })),
        );
        await this.assignNiche(creator.id, posts, clock());
      }
    } catch (error: unknown) {
      this.logger.warn('Outlier creator read failed', {
        creatorId: creator.id,
        error: error instanceof Error ? error.message : 'unknown',
      });
    }
    await this.claims.complete(creator.id, claimId, { missed: !isRead });
    return isRead;
  }

  /** A creator without a niche is still read and listed; it just never fails a read. */
  private async assignNiche(
    creatorId: string,
    posts: Parameters<OutlierCreatorNicheService['assign']>[1],
    now: Date,
  ): Promise<void> {
    try {
      await this.niches.assign(creatorId, posts, now);
    } catch (error: unknown) {
      this.logger.warn('Outlier creator niche failed', {
        creatorId,
        error: error instanceof Error ? error.message : 'unknown',
      });
    }
  }

  /**
   * Gives a niche to creators who are on the list without one, from the posts
   * already stored: their next read may come after those posts have left the
   * list. It runs after the reads, on what is left of the day's model calls.
   */
  private async nicheListedCreators(clock: () => Date): Promise<void> {
    try {
      const creators = await this.library.listCreatorsToNiche(
        OUTLIER_NICHE_MODEL_DAILY_CAP,
        clock(),
      );
      for (const creator of creators) {
        await this.assignNiche(creator.id, creator.posts, clock());
      }
    } catch (error: unknown) {
      this.logger.warn('Outlier listed creators niche failed', {
        error: error instanceof Error ? error.message : 'unknown',
      });
    }
  }

  /**
   * One line per run: how many listed creators have a niche and how many are
   * counted as "no niche", so a gap in the niche filter is visible (#12356).
   */
  private async logNicheCoverage(): Promise<void> {
    try {
      this.logger.log(
        'Outlier library niche coverage',
        await this.library.countCreatorsWithoutNiche(),
      );
    } catch (error: unknown) {
      this.logger.warn('Outlier niche coverage count failed', {
        error: error instanceof Error ? error.message : 'unknown',
      });
    }
  }
}
