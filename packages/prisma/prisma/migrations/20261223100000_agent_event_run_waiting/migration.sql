-- An event whose agent has its remaining credits held by a run in progress
-- waits for them (#14337). Its own migration: Postgres cannot use a new enum
-- label in the transaction that adds it.
ALTER TYPE "AgentEventRunStatus" ADD VALUE IF NOT EXISTS 'WAITING';
