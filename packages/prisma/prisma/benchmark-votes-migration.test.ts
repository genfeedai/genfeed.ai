import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const prismaDir = fileURLToPath(new URL('./', import.meta.url));
const schema = readFileSync(join(prismaDir, 'schema.prisma'), 'utf8');
const migration = readFileSync(
  join(prismaDir, 'migrations/20261208120000_benchmark_votes/migration.sql'),
  'utf8',
);

describe('benchmark_votes table', () => {
  it('defines BenchmarkVote mapped to benchmark_votes with match-scoped voter uniqueness', () => {
    expect(schema).toContain('model BenchmarkVote {');
    expect(schema).toContain('@@map("benchmark_votes")');
    expect(schema).toContain(
      '@@unique([matchId, voterKey], map: "benchmark_votes_match_voter_key")',
    );
    expect(schema).toContain(
      '@@index([seasonId, createdAt(sort: Asc)], map: "benchmark_votes_season_created_idx")',
    );
  });

  it('creates an expand-only migration with valid choice and distinct contestant checks', () => {
    expect(migration).toContain('CREATE TABLE "benchmark_votes"');
    expect(migration).toContain(
      'CREATE UNIQUE INDEX "benchmark_votes_match_voter_key"',
    );
    expect(migration).toContain(
      'CREATE INDEX "benchmark_votes_season_created_idx"',
    );
    expect(migration).toContain(`CHECK ("choice" IN ('a', 'b', 'tie'))`);
    expect(migration).toContain(`CHECK ("contestantA" <> "contestantB")`);
  });
});
