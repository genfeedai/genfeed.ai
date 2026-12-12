# AGENTS.md — Genfeed.ai

Open-source AI OS for content creation (AGPL-3.0). Bun + Turborepo monorepo: apps in `apps/*`,
shared code in `packages/*`. The code is the source of truth; checks and their failure messages
are the rules.

## Commands

- Test one package: `bun run test --filter=@genfeedai/[name]`, or `bunx vitest run <file>` inside
  the package.
- Format and lint: `bun run biome check --write <files>`. Never `bunx biome`.
- Build one package: `bunx turbo run build --filter=@genfeedai/[name]`. Never `bun run build` at
  the root.
- Before pushing: `bun run preflight` (static checks, affected typecheck, executable contracts).

## Rules no check owns

- When a check fails, fix the code it names. Never grow a baseline or allowlist to turn it green.
- Never loosen tenant scoping, authorization or a CI gate to make a change pass.
- Fix the root cause. No backward-compatibility wrappers, no new env vars. Delete dead code.
- A bug fix comes with a test that fails before the fix and asserts behaviour, not call counts.
- After focused verification, open a ready PR to `master` and enable squash auto-merge where
  supported. Use a draft only when explicitly requested. Report what you verified and what
  remains unverified. Monitor required checks on the latest commit and resolve failures until
  the PR merges. Respect branch protections.

## Claude model routing

- Standard implementation: Claude Sonnet 5.5.
- Big implementation (large or cross-cutting changes) and planning: Claude Opus 5.5 or newer.
- Audits, major or minor: the latest Claude Fable (5.2 today). Fable never implements or edits code.
