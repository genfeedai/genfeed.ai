import type { BenchmarkArenaChoice } from '@api/endpoints/public/dto/benchmark-arena-vote.dto';

/** Matches the public bench Elo parameters (K=24, seed 1500). */
export const ARENA_ELO_K_FACTOR = 24;
export const ARENA_ELO_SEED_RATING = 1500;

export interface ArenaVoteSample {
  matchId: string;
  contestantA: string;
  contestantB: string;
  choice: BenchmarkArenaChoice;
}

export interface ArenaLadderEntry {
  rank: number;
  contestantId: string;
  rating: number;
  votes: number;
  wins: number;
  losses: number;
  ties: number;
}

export interface ArenaMatchTally {
  a: number;
  b: number;
  tie: number;
  total: number;
}

export interface ArenaStandingsSummary {
  totalVotes: number;
  matchCount: number;
  ladder: ArenaLadderEntry[];
  matchTallies: Record<string, ArenaMatchTally>;
}

interface MutableStanding {
  contestantId: string;
  rating: number;
  votes: number;
  wins: number;
  losses: number;
  ties: number;
}

function expectedScore(rating: number, against: number): number {
  return 1 / (1 + 10 ** ((against - rating) / 400));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Computes Human Arena Elo standings and per-match crowd splits from an
 * ordered stream of verified votes. Ties are counted and shown, but like voids
 * on the automated bench they never move a contestant's rating.
 */
export function computeArenaStandings(
  votes: readonly ArenaVoteSample[],
): ArenaStandingsSummary {
  const standings = new Map<string, MutableStanding>();
  const tallies = new Map<string, ArenaMatchTally>();

  const getStanding = (contestantId: string): MutableStanding => {
    const existing = standings.get(contestantId);
    if (existing) return existing;
    const created: MutableStanding = {
      contestantId,
      losses: 0,
      rating: ARENA_ELO_SEED_RATING,
      ties: 0,
      votes: 0,
      wins: 0,
    };
    standings.set(contestantId, created);
    return created;
  };

  for (const vote of votes) {
    if (vote.contestantA === vote.contestantB) {
      continue;
    }

    const tally = tallies.get(vote.matchId) ?? {
      a: 0,
      b: 0,
      tie: 0,
      total: 0,
    };
    tally[vote.choice] += 1;
    tally.total += 1;
    tallies.set(vote.matchId, tally);

    const a = getStanding(vote.contestantA);
    const b = getStanding(vote.contestantB);
    a.votes += 1;
    b.votes += 1;

    if (vote.choice === 'tie') {
      a.ties += 1;
      b.ties += 1;
      continue;
    }

    const scoreA = vote.choice === 'a' ? 1 : 0;
    const deltaA =
      ARENA_ELO_K_FACTOR * (scoreA - expectedScore(a.rating, b.rating));
    a.rating += deltaA;
    b.rating -= deltaA;

    if (vote.choice === 'a') {
      a.wins += 1;
      b.losses += 1;
    } else {
      b.wins += 1;
      a.losses += 1;
    }
  }

  const ordered = [...standings.values()].sort(
    (one, two) =>
      two.rating - one.rating ||
      two.wins - one.wins ||
      one.contestantId.localeCompare(two.contestantId),
  );

  const ladder: ArenaLadderEntry[] = ordered.map((entry, index) => ({
    contestantId: entry.contestantId,
    losses: entry.losses,
    rank: index + 1,
    rating: round1(entry.rating),
    ties: entry.ties,
    votes: entry.votes,
    wins: entry.wins,
  }));

  return {
    ladder,
    matchCount: tallies.size,
    matchTallies: Object.fromEntries(tallies),
    totalVotes: votes.length,
  };
}
