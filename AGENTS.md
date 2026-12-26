# AGENTS.md — Genfeed.ai

Open-source AI OS for content creation (AGPL-3.0). Bun + Turborepo monorepo: apps in `apps/*`,
shared code in `packages/*`.

## Commands

- Test one package: `bun run test --filter=@genfeedai/[name]`, or `bunx vitest run <file>` inside
  the package.
- Format and lint: `bun run biome check --write <files>`. Never `bunx biome`.
- Build one package: `bunx turbo run build --filter=@genfeedai/[name]`. Never `bun run build` at
  the root.
- Before pushing: run Biome on the changed files and the focused tests for what you changed.
  GitHub runs the full checks, and required CI decides the merge.

## Rules no check owns

- When a check fails, fix the code it names. Never grow a baseline or allowlist to turn it green.
- Never loosen tenant scoping, authorization or a CI gate to make a change pass.
- Fix the root cause. No backward-compatibility wrappers, no new env vars. Delete dead code.
- A bug fix comes with a test that fails before the fix and asserts behaviour, not call counts.
- Open ready PRs to `master` with squash auto-merge. Draft only on request.
  Report verification and gaps. Fix failed checks and monitor through merge.

Model routing follows the agent's global configuration.
