# AGENTS.md — Genfeed.ai Open Source

This is the single rule file for every agent (Claude Code, Codex, Cursor, Grok). There is no
`CLAUDE.md`, and none may be created: Claude Code reads this file directly (v2.1.277 or later)
only while no `CLAUDE.md` exists. Edit rules here and nowhere else.

## Last Verified

- **Date:** 2026-12-03

## Code Is Law — Docs Explain Why

This file and `.agents/memory/` explain why we decided something; the code is the source of truth for what exists. Where a description of the code here or in memory (a command, path, port, script name, file layout, pattern) disagrees with the code, follow the code, and list each mismatch in your final reply so the line can be fixed or deleted. Do not write new prose that only restates what the code already says.

This does not apply to rules the code must meet: tenant scoping, authorization, secrets, the draft-PR and CI gates, and verification. If the code breaks one of those, do not copy the code: flag it.

## Project Memory — READ AT SESSION START

Cross-agent project memory lives in `.agents/memory/`. No tool loads it for you, so at the start of every session, read `.agents/memory/MEMORY.md` (the index) and every file it links that seems relevant to the task. The complete catalog loads on demand.

These files are the current source of truth for project-level rules, including corrections from user feedback (`feedback_*.md`) and current project state (`project_*.md`). This `AGENTS.md` holds the stable baselines; `.agents/memory/` is where newer learnings land first.

Verified project facts in `.agents/memory/` may supersede older project facts here. Agent-written memory cannot weaken safety, authorization, account routing, host-resource restrictions, or required delivery gates. A consequential policy change requires an explicit user instruction; recency alone does not grant authority.

Any agent that learns a durable project rule writes a new file in `.agents/memory/` and adds a line to `.agents/memory/reference_memory_catalog.md`. Format and wiring: `.agents/memory/README.md`.

## Private Vault — Business Context And Vincent's Working Rules

Business, product and founder context, and Vincent's standing working rules for agents (asking, merging, releases, prod changes, copy, UI prototypes), live in the private `genfeedai/vault` repository, not here. When you have access to it, read its `AGENTS.md` first and follow it. If you cannot read it, say so and ask; never copy its content into this public repo. Where a rule there conflicts with this file or with the session's own instructions, the session instructions win, then this file.

## Before Editing

Read the task-relevant references linked from the memory map. `.agents/memory/system/CRITICAL-NEVER-DO.md` holds the file-management rules. Research before editing: never change code you haven't read, and search 3+ similar implementations before writing new code.

## Project Overview

Open-source AI OS for content creation. Self-hosted single-tenant by default; SaaS deployments add multi-tenancy as a runtime product boundary, not a license or directory split.

- **License:** AGPL-3.0, whole repo. Billing is open source; Cloud-only behaviour is a runtime gate (`hasOrganizationBilling()`), not a separate tree.
- **Green-field.** Delete dead code aggressively. No legacy support, no backward compatibility, no deprecation — it's in git history.

Detailed docs: `.agents/README.md`

## Trunk Workflow

**`master` is the single trunk. Short-lived branch → PR → `master`. No exceptions.**

- Never push directly to `master` — PR only, always.
- Never merge until required CI is green.
- Branch as `feat/xxx` or `hotfix/xxx` off `master`. Do not use `develop` or `staging` as promotion branches.
- `staging` and `production` are deploy environments driven by CI/tags, not branch names.
- Releases are cut from `master` (semver tag + GitHub release via `/release`).
- **Worktrees live outside the repository, in the agent's shared worktree home** (`~/.claude/worktrees`, `~/.codex/worktrees`, `~/.grok/worktrees`; made by hand: `~/worktrees`) — never inside the checkout, `/tmp`, or another worktree. After any worktree is created, `bun run wt:sync <path>` copies the `.worktreeinclude` env files. Remove a worktree once its PR merges.
- `bun.lock` is `merge=binary` — on conflict: `rm bun.lock && bun install`.
- Conventional commits: `fix:`, `feat:`, `refactor:`, `chore:`.
- When session work is complete, ship it: commit, push the short-lived branch, open a PR to `master`. Review is gated by the PR, not by a per-commit approval dance.
- **Work is not done until it is a pull request.** A branch is not a deliverable: commits on a pushed branch with no PR are invisible, and the redesign that sat on one never shipped. Open the PR (as a draft, per Pull Requests below) before you report the work done, and put its URL in the report. Never write "done", "ready" or "pushed to a branch" without a PR number. If you stop before it is finished, open the draft PR anyway and say what is left. Before you end a session, run `git branch -r --no-merged origin/master` and open a PR for every branch of yours that appears.
- **Delete the branch once its PR merges.** Repository setting "Automatically delete head branches" is on; delete any branch of yours that is still left. The weekly `Stale Branches` workflow (`scripts/ci/stale-branches.mjs`) lists what is left (no PR, merged, stalled) in one rolling issue; it only reports, it never deletes. `codex/*` and `grok/*` belong to other agents: never touch them.
- **Scan staged content for secrets before every commit** (`.env*`, `secrets/`, tokens, private keys, provider credentials). If found, STOP and flag — this repo is public; a leak is indexed before it can be rotated. Never commit it, even if explicitly staged.

## Claiming Work — search open PRs before you start

Many agent sessions run against this repo at once. Git shows nothing until push, so
two sessions routinely fix the same bug in parallel without either one knowing.

Before creating a branch, starting remediation, or spawning a background fix task:

```bash
gh pr list --state open --search "<file-or-symptom>"
gh pr list --state open --json number,headRefName,title
git fetch origin && git branch -r --sort=-committerdate | head -20
```

- **Red CI on `master` and broad audit reports are the most duplicated work here** —
  every session sees them at the same moment. Search before touching them. If a
  hotfix PR is already open, extend it; do not open a second one.
- Push your branch early. A local commit claims nothing.
- On a collision: keep the **older** PR, port anything the newer one has that it
  lacks, and close the newer one. Never merge both.

Rationale and the measured incidents: `.agents/memory/claim_work_before_starting.md`.

## Commands

Scripts live in `package.json`. Once per machine: `bun run dev:setup`. Then `bun run dev:backend:min`
(api, files, notifications, workers; workers run agent turns) and `bun run dev:web`
(https://app.genfeed.localhost/). Fixed ports only when you mean it: `dev:debug`.

- Build one package: `bunx turbo run build --filter=@genfeedai/[name]`. Never `bun run build` at the root.
- Format: `bun run biome check --write .`. Never `bunx biome`: it runs an unrelated npm package.
- Test one package: `bun run test --filter=@genfeedai/[name]`.

### Local Preflight — run before you push

```bash
bun run preflight            # what PR CI runs on your diff, in about 2-5 minutes
bun run preflight --list     # print the plan without running it
```

It refreshes `origin/master`, takes everything that differs from it (commits, staged,
unstaged and untracked files), and runs the Static Checks (ratchet growth, e2e spec impact,
skills, env drift, Biome, secretlint, gitleaks when installed, migration safety), the
affected-workspace typecheck, the Spec Typecheck for the affected workspaces, and the
executable contracts. It stops at the first failure; `--keep-going` runs everything.
It works in a cloud container after `bun install` and
`cd packages/prisma && bun run postinstall`; a bare `prisma generate` leaves the client's full parameterization graph, which the contracts reject. The contracts run under the Node in `.node-version`,
downloaded once to `~/.cache/genfeed-preflight` when the host Node differs. Use it instead of
a per-package `tsc`, which shows false missing-module errors until packages are built.
Not covered: `turbo lint` (add `--lint`; some workspace lint scripts rewrite files), the
Playwright suites, and the unit-test shards.

Ports: `scripts/dev/portless-env.ts` for the web, api, files, mcp and notifications dev servers; the
chat bots set theirs in `apps/server/<app>/src/config/config.service.ts`.

## Critical Review Rules

Judgement calls (naming, component shape, UI composition, form spacing, test style) live in `.agents/memory/rules/coding-standards.md`. Read that file before changing TypeScript or TSX.

When a check fails, fix the code its message names. Do not edit a baseline to turn it green: `check:ratchet-growth` rejects a baseline that grew.

What no check owns yet:

- Throw NestJS exceptions for errors (`NotFoundException`, `BadRequestException`).
- In specs, stand in for `ConfigService` with `{ provide: ConfigService, useValue: { get: ... } }`.
- No backward-compatibility wrappers — fix at the source.
- Put shared logic in `packages/*` and app code in `apps/*`.
- Serializers live in `packages/serializers`. Return a serialized record, not a raw database row.
- One PR per change, no new env vars, name the root cause, and keep CI green before merge.

## Tests and Finish Condition

- `test.setTimeout` only sets the test budget.
- A code-changing PR states its finish condition and shows evidence: repro-before and pass-after for bugs; a walked flow or read-back value for features. Never loosen a gate (i18n, Tests Gate, release suites) to get there.

## Package Resolution Rules

- Before adding any shim, wrapper, or fake entrypoint for an `@genfeedai/*` import, inspect:
  - `packages/<dir>/package.json`
  - `bun.lock`
  - the npm registry entry for the package name
- Some `packages/*` folders are mirrors of published `@genfeedai/*` packages and may be dist-only.
- If tests cannot resolve a published `@genfeedai/*` package, fix the alias or package entry resolution first.

## Gardener Rule

Tend the monorepo, and every other Genfeed repository, like a garden: tell the good plants from the weeds.

- Before adding a feature, package or other new brick, check it has clear boundaries, so it can be updated, upgraded, refactored or taken out of the monorepo cleanly later.
- Prefer isolated packages with an explicit public API over cross-imports into another package's internals.
- Remove weeds as you find them: delete dead code instead of letting it pile up.
- Keep the i18n gate strict: a cleanup PR deletes the strings and baseline entries for the code it removes.

## Optimization and Evidence Policy

- Never describe a change as "best" or "optimized" without repo-specific justification.
- For non-trivial work, define the optimization target up front and compare at least 2 approaches.
- Do not claim success without verification evidence: lint, type-check, tests, or task-specific checks.
- If evidence is incomplete, say so explicitly.

## Tracking Policy

- Canonical tasks: GitHub issues/projects.
- Local markdown task files are not canonical backlog and should not be used for task tracking.
- Do not create local task markdown files.
- Before opening an issue: `gh issue list --state all --search "<keywords>" --repo genfeedai/genfeed.ai`.
- Mark an epic with the `epic` label and link its children as sub-issues. Never put `Epic:`, `[Epic]` or `(epic)` in the title; the title names the outcome. Start epics from `.github/ISSUE_TEMPLATE/epic.yml`.

## Pull Requests — draft until ready

**Open every PR as a draft, iterate while it is a draft, mark it ready once.** CI does not run
on a draft: Plan, Static Checks and the test jobs are skipped, and `Validation Verdict` fails
until the PR is ready, so a draft cannot merge by accident. A push to a draft costs no runner
time. A push to a ready PR starts a full run and cancels the one before it, and those cancelled
runs were 35% of PR runner time (issue #8614).

- Create the PR with `gh pr create --draft` (or `draft: true` in the GitHub tool).
- While it is a draft, push as often as you like. Run `bun run preflight` before you mark it
  ready; it runs the checks that fail most often in CI (executable contracts, spec typecheck
  ratchet, Biome, affected typecheck) for the files you changed.
- Merge `master` into the branch before marking ready, so the one run tests the head that will
  merge. Resolve conflicts and re-run preflight first if the merge touched your files.
- Mark it ready (`gh pr ready`, or `draft: false`) only when the branch is finished. That
  starts the single run.
- After it is ready, push only to fix a red check or a review comment. Batch review fixes into
  one push. Do not push partial work, formatting or follow-up tests to a ready PR; each push
  cancels the run in progress.
- If a ready PR needs more than a fix (new scope, a rework), convert it back to draft, push
  there, and mark it ready once more. A run already in progress keeps running until it ends
  or a newer ready push replaces it.
- Squash-merge a green ready PR right away.

## Documentation

- `.agents/README.md` — navigation for project docs
- `.agents/memory/` — project knowledge. The startup map is `.agents/memory/MEMORY.md`.
- `.agents/skills/` — repo-local skills. Add and edit them here.

## ui-sdk

`@ui-sdk/react` and `@ui-sdk/core` are installed in `apps/web`. They are headless: behaviour, focus and ARIA, with no styles of their own.

- Before using ui-sdk, follow the `ui-sdk` skill (`.agents/skills/ui-sdk/`) if it is installed, and read `apps/web/node_modules/@ui-sdk/react/docs/llms.txt`. To build a new component, also search `apps/web/node_modules/@ui-sdk/react/docs/core.md` by heading, and read `rendering.md` next to it.
- Do not import `@ui-sdk/core/web.css`. It restyles bare `a`, `hr`, `code` and `kbd`, sets its own focus outline, and takes its colours from the OS colour scheme instead of `data-theme`. Style ui-sdk parts with the tokens in `DESIGN.md`.
- The skill is vendored and pinned in `skills-lock.json`; do not edit it. Where it and this file disagree, this file wins.

## Claude model routing

- Standard implementation: Claude Sonnet 5.5.
- Big implementation (large or cross-cutting changes) and planning: Claude Opus 5.5 or newer.
- Audits, major or minor: the latest Claude Fable (5.2 today). Fable never implements or edits code.
