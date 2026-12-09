vi.mock(
  '@api/endpoints/public/services/public-benchmark-arena.service',
  () => ({
    PublicBenchmarkArenaService: class {},
  }),
);

import { PublicBenchmarkArenaController } from '@api/endpoints/public/controllers/benchmark/public-benchmark-arena.controller';
import type { BenchmarkArenaVoteDto } from '@api/endpoints/public/dto/benchmark-arena-vote.dto';
import {
  type ArenaLadderResponse,
  PublicBenchmarkArenaService,
  type RecordArenaVoteResponse,
} from '@api/endpoints/public/services/public-benchmark-arena.service';
import { Test, type TestingModule } from '@nestjs/testing';
import type { Request } from 'express';

const ARENA_LADDER: ArenaLadderResponse = {
  ladder: [
    {
      contestantId: 'genfeed-compiled.seedream-5-pro',
      losses: 0,
      rank: 1,
      rating: 1512,
      ties: 0,
      votes: 1,
      wins: 1,
    },
  ],
  matchCount: 1,
  matchTallies: { 'm-1': { a: 1, b: 0, tie: 0, total: 1 } },
  seasonId: 's1-image',
  totalVotes: 1,
};

const VOTE_RESULT: RecordArenaVoteResponse = {
  ...ARENA_LADDER,
  accepted: true,
  duplicate: false,
  matchId: 'm-1',
  matchTally: { a: 1, b: 0, tie: 0, total: 1 },
};

describe('PublicBenchmarkArenaController', () => {
  let controller: PublicBenchmarkArenaController;
  let arenaService: {
    getArenaLadder: ReturnType<typeof vi.fn>;
    recordVote: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    arenaService = {
      getArenaLadder: vi.fn().mockResolvedValue(ARENA_LADDER),
      recordVote: vi.fn().mockResolvedValue(VOTE_RESULT),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [PublicBenchmarkArenaController],
      providers: [
        { provide: PublicBenchmarkArenaService, useValue: arenaService },
      ],
    }).compile();

    controller = module.get(PublicBenchmarkArenaController);
  });

  afterEach(() => vi.clearAllMocks());

  it('returns the Human Arena standings wrapped in a data envelope', async () => {
    await expect(controller.getSeasonArena('s1-image')).resolves.toEqual({
      data: ARENA_LADDER,
    });
    expect(arenaService.getArenaLadder).toHaveBeenCalledWith('s1-image');
  });

  it('forwards vote payloads along with visitor IP and user-agent', async () => {
    const dto: BenchmarkArenaVoteDto = {
      choice: 'a',
      contestantA: 'genfeed-compiled.seedream-5-pro',
      contestantB: 'bytedance.seedream-5-pro',
      matchKey: 'm-1',
      seasonKey: 's1-image',
      taskKey: 'text-in-image',
    };
    const request = {
      headers: { 'user-agent': 'Mozilla/5.0' },
      ip: '198.51.100.12',
    } as unknown as Request;

    await expect(controller.recordVote(request, dto)).resolves.toEqual({
      data: VOTE_RESULT,
    });
    expect(arenaService.recordVote).toHaveBeenCalledWith(dto, {
      ip: '198.51.100.12',
      userAgent: 'Mozilla/5.0',
    });
  });
});
