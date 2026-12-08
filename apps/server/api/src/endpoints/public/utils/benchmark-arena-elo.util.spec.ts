import {
  ARENA_ELO_SEED_RATING,
  computeArenaStandings,
} from '@api/endpoints/public/utils/benchmark-arena-elo.util';

describe('computeArenaStandings', () => {
  it('returns an empty ladder when no votes have been recorded', () => {
    expect(computeArenaStandings([])).toEqual({
      ladder: [],
      matchCount: 0,
      matchTallies: {},
      totalVotes: 0,
    });
  });

  it('computes K=24 Elo from seed 1500 and tracks per-match crowd tallies', () => {
    const summary = computeArenaStandings([
      {
        choice: 'a',
        contestantA: 'genfeed-compiled.seedream-5-pro',
        contestantB: 'bytedance.seedream-5-pro',
        matchId: 'm-1',
      },
      {
        choice: 'a',
        contestantA: 'genfeed-compiled.seedream-5-pro',
        contestantB: 'bytedance.seedream-5-pro',
        matchId: 'm-1',
      },
      {
        choice: 'b',
        contestantA: 'genfeed-compiled.seedream-5-pro',
        contestantB: 'bytedance.seedream-5-pro',
        matchId: 'm-1',
      },
    ]);

    expect(summary.totalVotes).toBe(3);
    expect(summary.matchCount).toBe(1);
    expect(summary.matchTallies['m-1']).toEqual({
      a: 2,
      b: 1,
      tie: 0,
      total: 3,
    });
    expect(summary.ladder[0]).toMatchObject({
      contestantId: 'genfeed-compiled.seedream-5-pro',
      losses: 1,
      rank: 1,
      ties: 0,
      votes: 3,
      wins: 2,
    });
    expect(summary.ladder[0].rating).toBeGreaterThan(ARENA_ELO_SEED_RATING);
    expect(summary.ladder[1].rating).toBeLessThan(ARENA_ELO_SEED_RATING);
  });

  it('counts ties without changing either contestant rating', () => {
    const summary = computeArenaStandings([
      {
        choice: 'tie',
        contestantA: 'bytedance.seedream-5-pro',
        contestantB: 'google.nano-banana-2',
        matchId: 'm-tie',
      },
    ]);

    expect(summary.matchTallies['m-tie']).toEqual({
      a: 0,
      b: 0,
      tie: 1,
      total: 1,
    });
    expect(summary.ladder).toEqual([
      {
        contestantId: 'bytedance.seedream-5-pro',
        losses: 0,
        rank: 1,
        rating: ARENA_ELO_SEED_RATING,
        ties: 1,
        votes: 1,
        wins: 0,
      },
      {
        contestantId: 'google.nano-banana-2',
        losses: 0,
        rank: 2,
        rating: ARENA_ELO_SEED_RATING,
        ties: 1,
        votes: 1,
        wins: 0,
      },
    ]);
  });
});
