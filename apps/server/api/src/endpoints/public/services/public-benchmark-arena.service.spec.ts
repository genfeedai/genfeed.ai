import type { BenchmarkArenaVoteDto } from '@api/endpoints/public/dto/benchmark-arena-vote.dto';
import {
  BENCH_JOURNAL_FETCHER,
  benchmarkVoterKey,
  PublicBenchmarkArenaService,
  type PublishedBenchMatch,
  parseBenchJournalJsonl,
} from '@api/endpoints/public/services/public-benchmark-arena.service';
import { CacheService } from '@api/services/cache/cache.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { BadRequestException } from '@nestjs/common';
import { Test } from '@nestjs/testing';

const PUBLISHED_MATCH: PublishedBenchMatch = {
  contestantA: 'genfeed-compiled.seedream-5-pro',
  contestantB: 'bytedance.seedream-5-pro',
  id: 's1-image:text-in-image:genfeed-compiled.seedream-5-pro~bytedance.seedream-5-pro',
  seasonId: 's1-image',
  state: 'recorded',
  taskId: 'text-in-image',
};

const VALID_VOTE: BenchmarkArenaVoteDto = {
  choice: 'a',
  contestantA: PUBLISHED_MATCH.contestantA,
  contestantB: PUBLISHED_MATCH.contestantB,
  matchKey: PUBLISHED_MATCH.id,
  seasonKey: PUBLISHED_MATCH.seasonId,
  taskKey: PUBLISHED_MATCH.taskId,
};

const HUMAN_VISITOR = {
  ip: '203.0.113.42',
  userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
};

describe('PublicBenchmarkArenaService', () => {
  let service: PublicBenchmarkArenaService;
  let storedVotes: Array<{
    choice: string;
    contestantA: string;
    contestantB: string;
    matchId: string;
    seasonId: string;
    taskId: string;
    voterKey: string;
  }>;
  let cacheInvalidate: ReturnType<typeof vi.fn>;
  let journalFetcher: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    storedVotes = [];
    cacheInvalidate = vi.fn().mockResolvedValue(undefined);
    journalFetcher = vi.fn().mockResolvedValue([PUBLISHED_MATCH]);

    const prismaMock = {
      benchmarkVote: {
        create: vi.fn(
          async ({ data }: { data: (typeof storedVotes)[number] }) => {
            const exists = storedVotes.some(
              (row) =>
                row.matchId === data.matchId && row.voterKey === data.voterKey,
            );
            if (exists) {
              throw Object.assign(new Error('Unique constraint failed'), {
                code: 'P2002',
              });
            }
            storedVotes.push(data);
            return { id: `vote-${storedVotes.length}`, ...data };
          },
        ),
        findMany: vi.fn(async ({ where }: { where: { seasonId: string } }) =>
          storedVotes.filter((row) => row.seasonId === where.seasonId),
        ),
      },
    };

    const module = await Test.createTestingModule({
      providers: [
        PublicBenchmarkArenaService,
        { provide: PrismaService, useValue: prismaMock },
        {
          provide: CacheService,
          useValue: { invalidateByTags: cacheInvalidate },
        },
        { provide: BENCH_JOURNAL_FETCHER, useValue: journalFetcher },
      ],
    }).compile();

    service = module.get(PublicBenchmarkArenaService);
  });

  afterEach(() => vi.clearAllMocks());

  it('records a verified human vote, updates Elo, and hashes voter identity', async () => {
    const result = await service.recordVote(VALID_VOTE, HUMAN_VISITOR);

    expect(result.accepted).toBe(true);
    expect(result.duplicate).toBe(false);
    expect(result.totalVotes).toBe(1);
    expect(result.matchTally).toEqual({ a: 1, b: 0, tie: 0, total: 1 });
    expect(result.ladder[0]).toMatchObject({
      contestantId: PUBLISHED_MATCH.contestantA,
      rank: 1,
      rating: 1512,
      wins: 1,
    });
    expect(storedVotes[0].voterKey).toBe(
      benchmarkVoterKey(VALID_VOTE.matchKey, HUMAN_VISITOR),
    );
    expect(storedVotes[0].voterKey).not.toContain(HUMAN_VISITOR.ip);
    expect(cacheInvalidate).toHaveBeenCalledWith(['benchmark']);
  });

  it('treats repeat votes from the same visitor on the same match as idempotent duplicates', async () => {
    await service.recordVote(VALID_VOTE, HUMAN_VISITOR);
    const second = await service.recordVote(
      { ...VALID_VOTE, choice: 'b' },
      HUMAN_VISITOR,
    );

    expect(second.accepted).toBe(false);
    expect(second.duplicate).toBe(true);
    expect(second.totalVotes).toBe(1);
    expect(second.matchTally).toEqual({ a: 1, b: 0, tie: 0, total: 1 });
  });

  it('ignores bot user-agents without storing votes', async () => {
    const result = await service.recordVote(VALID_VOTE, {
      ip: '203.0.113.99',
      userAgent: 'Googlebot/2.1 (+http://www.google.com/bot.html)',
    });

    expect(result.accepted).toBe(false);
    expect(result.duplicate).toBe(false);
    expect(result.totalVotes).toBe(0);
    expect(storedVotes).toHaveLength(0);
  });

  it('rejects votes for unknown matches or tampered contestant metadata', async () => {
    await expect(
      service.recordVote(
        { ...VALID_VOTE, matchKey: 's1-image:invented-match' },
        HUMAN_VISITOR,
      ),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.recordVote(
        { ...VALID_VOTE, contestantB: 'spam.fake-model' },
        HUMAN_VISITOR,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('parses JSONL bench match journals cleanly and skips malformed lines', () => {
    const parsed = parseBenchJournalJsonl(
      [
        JSON.stringify({
          a: { contestantId: 'a.model' },
          b: { contestantId: 'b.model' },
          id: 'm-1',
          seasonId: 's1-image',
          state: 'recorded',
          taskId: 'text-in-image',
        }),
        'not-json',
        '',
      ].join('\n'),
      's1-image',
    );

    expect(parsed).toEqual([
      {
        contestantA: 'a.model',
        contestantB: 'b.model',
        id: 'm-1',
        seasonId: 's1-image',
        state: 'recorded',
        taskId: 'text-in-image',
      },
    ]);
  });
});
