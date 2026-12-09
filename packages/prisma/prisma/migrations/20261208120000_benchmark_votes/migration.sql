-- Human Arena votes for public benchmark matches (genfeed.ai/benchmark).
-- Expand only: a new global table, nothing existing changes. One vote per
-- hashed visitor digest per match, with choice constrained to 'a' | 'b' | 'tie'
-- and distinct contestants enforced at the database layer.

CREATE TABLE "benchmark_votes" (
  "id" TEXT NOT NULL,
  "seasonId" TEXT NOT NULL,
  "matchId" TEXT NOT NULL,
  "taskId" TEXT NOT NULL,
  "contestantA" TEXT NOT NULL,
  "contestantB" TEXT NOT NULL,
  "choice" TEXT NOT NULL,
  "voterKey" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "benchmark_votes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "benchmark_votes_choice_check" CHECK ("choice" IN ('a', 'b', 'tie')),
  CONSTRAINT "benchmark_votes_distinct_contestants_check" CHECK ("contestantA" <> "contestantB")
);

CREATE UNIQUE INDEX "benchmark_votes_match_voter_key"
  ON "benchmark_votes" ("matchId", "voterKey");

CREATE INDEX "benchmark_votes_season_created_idx"
  ON "benchmark_votes" ("seasonId", "createdAt" ASC);
