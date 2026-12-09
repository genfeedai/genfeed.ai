import { createHash } from 'node:crypto';
import type {
  BenchmarkArenaChoice,
  BenchmarkArenaVoteDto,
} from '@api/endpoints/public/dto/benchmark-arena-vote.dto';
import {
  isCountableVisitor,
  type PublicVisitor,
} from '@api/endpoints/public/services/public-views.service';
import {
  type ArenaLadderEntry,
  type ArenaMatchTally,
  computeArenaStandings,
} from '@api/endpoints/public/utils/benchmark-arena-elo.util';
import { CacheService } from '@api/services/cache/cache.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  Inject,
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';

export const BENCH_JOURNAL_FETCHER = Symbol('BENCH_JOURNAL_FETCHER');

const BENCHMARK_CONTENTS_API_BASE =
  'https://api.github.com/repos/genfeedai/benchmark/contents';
const JOURNAL_FETCH_TIMEOUT_MS = 8_000;
const JOURNAL_CACHE_TTL_MS = 5 * 60_000;
const MAX_ARENA_VOTES_PER_SEASON = 50_000;
const SEASON_ID_PATTERN = /^[a-z0-9-]+$/;

export interface PublishedBenchMatch {
  id: string;
  seasonId: string;
  taskId: string;
  contestantA: string;
  contestantB: string;
  state: string;
}

export interface ArenaLadderResponse {
  seasonId: string;
  totalVotes: number;
  matchCount: number;
  ladder: ArenaLadderEntry[];
  matchTallies: Record<string, ArenaMatchTally>;
}

export interface RecordArenaVoteResponse extends ArenaLadderResponse {
  accepted: boolean;
  duplicate: boolean;
  matchId: string;
  matchTally: ArenaMatchTally;
}

export type BenchJournalFetcher = (
  seasonId: string,
) => Promise<readonly PublishedBenchMatch[]>;

export function benchmarkVoterKey(
  matchId: string,
  visitor: PublicVisitor,
): string {
  return createHash('sha256')
    .update(`${matchId}|${visitor.ip}|${visitor.userAgent}`)
    .digest('hex');
}

/** Parses `data/matches/<seasonId>.jsonl` from the public benchmark repository. */
export function parseBenchJournalJsonl(
  raw: string,
  seasonId: string,
): PublishedBenchMatch[] {
  const matches: PublishedBenchMatch[] = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!isRecord(parsed)) continue;
    const a = isRecord(parsed.a) ? parsed.a : null;
    const b = isRecord(parsed.b) ? parsed.b : null;
    if (
      typeof parsed.id !== 'string' ||
      typeof parsed.taskId !== 'string' ||
      typeof parsed.state !== 'string' ||
      typeof a?.contestantId !== 'string' ||
      typeof b?.contestantId !== 'string'
    ) {
      continue;
    }
    matches.push({
      contestantA: a.contestantId,
      contestantB: b.contestantId,
      id: parsed.id,
      seasonId:
        typeof parsed.seasonId === 'string' ? parsed.seasonId : seasonId,
      state: parsed.state,
      taskId: parsed.taskId,
    });
  }
  return matches;
}

async function fetchPublishedBenchJournal(
  seasonId: string,
): Promise<PublishedBenchMatch[]> {
  const response = await fetch(
    `${BENCHMARK_CONTENTS_API_BASE}/data/matches/${encodeURIComponent(seasonId)}.jsonl`,
    {
      headers: { Accept: 'application/vnd.github.raw+json' },
      signal: AbortSignal.timeout(JOURNAL_FETCH_TIMEOUT_MS),
    },
  );
  if (response.status === 404) {
    return [];
  }
  if (!response.ok) {
    throw new ServiceUnavailableException(
      `Published benchmark journal for ${seasonId} could not be verified`,
    );
  }
  return parseBenchJournalJsonl(await response.text(), seasonId);
}

function isPrismaUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

/**
 * Records verified anonymous human A/B votes for public benchmark matches and
 * derives the live Human Arena Elo leaderboard. Every submitted vote is checked
 * against the published `genfeedai/benchmark` match journal so unknown match ids
 * or fabricated contestant names can never enter the ladder.
 */
@Traced()
@Injectable()
export class PublicBenchmarkArenaService {
  private readonly journalCache = new Map<
    string,
    { expiresAt: number; matches: Map<string, PublishedBenchMatch> }
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly cacheService: CacheService,
    @Optional()
    @Inject(BENCH_JOURNAL_FETCHER)
    private readonly journalFetcher?: BenchJournalFetcher,
  ) {}

  async getArenaLadder(seasonId: string): Promise<ArenaLadderResponse> {
    if (!SEASON_ID_PATTERN.test(seasonId)) {
      throw new BadRequestException('Invalid benchmark season id');
    }

    // tenant-scope-ignore: benchmark_votes is a global public arena table with no tenant ownership
    const rows = await this.prisma.benchmarkVote.findMany({
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        choice: true,
        contestantA: true,
        contestantB: true,
        matchId: true,
      },
      take: MAX_ARENA_VOTES_PER_SEASON,
      where: { seasonId },
    });

    const summary = computeArenaStandings(
      rows.map((row) => ({
        choice: row.choice as BenchmarkArenaChoice,
        contestantA: row.contestantA,
        contestantB: row.contestantB,
        matchId: row.matchId,
      })),
    );

    return {
      seasonId,
      ...summary,
    };
  }

  async recordVote(
    dto: BenchmarkArenaVoteDto,
    visitor: PublicVisitor,
  ): Promise<RecordArenaVoteResponse> {
    if (dto.contestantA === dto.contestantB) {
      throw new BadRequestException('Contestants A and B must differ');
    }

    await this.assertPublishedMatch(dto);

    if (!isCountableVisitor(visitor)) {
      const current = await this.getArenaLadder(dto.seasonKey);
      return {
        ...current,
        accepted: false,
        duplicate: false,
        matchId: dto.matchKey,
        matchTally: current.matchTallies[dto.matchKey] ?? {
          a: 0,
          b: 0,
          tie: 0,
          total: 0,
        },
      };
    }

    const voterKey = benchmarkVoterKey(dto.matchKey, visitor);
    let accepted = true;
    let duplicate = false;

    try {
      // tenant-scope-ignore: benchmark_votes is a global public arena table with no tenant ownership
      await this.prisma.benchmarkVote.create({
        data: {
          choice: dto.choice,
          contestantA: dto.contestantA,
          contestantB: dto.contestantB,
          matchId: dto.matchKey,
          seasonId: dto.seasonKey,
          taskId: dto.taskKey,
          voterKey,
        },
      });
    } catch (error) {
      if (!isPrismaUniqueViolation(error)) {
        throw error;
      }
      accepted = false;
      duplicate = true;
    }

    if (accepted) {
      await this.cacheService
        .invalidateByTags(['benchmark'])
        .catch(() => undefined);
    }

    const updated = await this.getArenaLadder(dto.seasonKey);
    return {
      ...updated,
      accepted,
      duplicate,
      matchId: dto.matchKey,
      matchTally: updated.matchTallies[dto.matchKey] ?? {
        a: 0,
        b: 0,
        tie: 0,
        total: 0,
      },
    };
  }

  private async assertPublishedMatch(
    dto: BenchmarkArenaVoteDto,
  ): Promise<void> {
    const journal = await this.loadPublishedJournal(dto.seasonKey);
    const match = journal.get(dto.matchKey);
    if (match?.state !== 'recorded') {
      throw new BadRequestException(
        `Match "${dto.matchKey}" is not a recorded match in season "${dto.seasonKey}"`,
      );
    }
    if (
      match.taskId !== dto.taskKey ||
      match.contestantA !== dto.contestantA ||
      match.contestantB !== dto.contestantB
    ) {
      throw new BadRequestException(
        `Match "${dto.matchKey}" metadata does not match the published benchmark journal`,
      );
    }
  }

  private async loadPublishedJournal(
    seasonId: string,
  ): Promise<Map<string, PublishedBenchMatch>> {
    const now = Date.now();
    const cached = this.journalCache.get(seasonId);
    if (cached && cached.expiresAt > now) {
      return cached.matches;
    }

    const fetcher = this.journalFetcher ?? fetchPublishedBenchJournal;
    const rows = await fetcher(seasonId);
    const indexed = new Map(rows.map((row) => [row.id, row]));
    this.journalCache.set(seasonId, {
      expiresAt: now + JOURNAL_CACHE_TTL_MS,
      matches: indexed,
    });
    return indexed;
  }
}
