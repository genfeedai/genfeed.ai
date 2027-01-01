# E2E tiers

Canonical contract for API and Playwright end-to-end suites. Use these
names everywhere — scripts, workflows, and reports.

| Tier | Meaning | Playwright | API |
| --- | --- | --- | --- |
| `core` | Release/deploy gate. Small mocked (Playwright) or release-critical (API) subset. | `test:e2e:core` (`scripts/playwright-e2e-tiers.mjs --tier=core`) / `test:e2e:sharded` → `playwright/configs/playwright.config.ts` (`app-core`). CI job `e2e-frontend` in `e2e.yml`. | `apps/server/api` `test:e2e:core` via `scripts/api-e2e-tiers.ts`. CI job `e2e-api`. |
| `authed` | Hermetic real Better Auth smoke. Gates the Playwright nightly; `continue-on-error` on deploy. | `test:e2e:authed` → `playwright/configs/playwright.config.ts` (`app-authed`). CI job `e2e-frontend-authed`. | No API authed tier. |
| `full` | Every discoverable mocked-app spec except explicit quarantines; other execution lanes are listed separately. Not a `needs` of releases; a green exact-SHA run is required as release evidence (see Production gates). Nightly failures remain actionable. | `test:e2e:full` → `scripts/playwright-e2e-tiers.mjs` using `playwright/configs/playwright.config.ts` (`app-core`). Nightly workflow `playwright-full-nightly.yml`. | `apps/server/api` `test:e2e:full`. CI job `e2e-api-full` in `e2e.yml` (after each merge, nightly, manual, release) and `api-e2e-full` in `_ci-validation.yml` (pull requests that touch the server). |
| `isolated-publish` | Disposable Postgres + Redis publish journey. Fake publishers only. Not a PR required check and never attached to mocked Playwright core or the production `workflow_call` path. | None. Playwright stays off this lane. | `apps/server/api` `test:e2e:isolated-publish`. CI job `e2e-isolated-publish` in `e2e.yml` (nightly schedule + `workflow_dispatch` only). Tracking: #3836. |

## Production gates

`full-suite.yml` calls `e2e.yml`, which gates production on Playwright `core`
plus API `core`. Playwright `authed` stays non-gating on that deploy path.
Playwright `full` must never be `uses`/`needs` of `full-suite.yml` or
`release.yml`.

`release.yml` additionally requires a green run of Playwright Full
(`playwright-full-nightly.yml`) and Learning Runtime (`learning-runtime.yml`)
for the release SHA, checked by `scripts/ci/browser-suite-evidence.mjs` in
`validate-release`. This reads evidence only: it neither starts nor waits for
those suites.

- A verdict on the exact release SHA decides. A newer green re-run clears an
  earlier red for the same SHA; a cancelled run is never a verdict.
- An exact-SHA run still in flight blocks; re-run Release once it finishes.
- With neither, the newest verdict on the nearest master commit before the
  release SHA from the last 48 hours decides. A green run there counts only if
  every file changed since is neutral for that suite: files the suite never
  builds or runs, such as `apps/server/` for Playwright Full or `apps/web/` for
  Learning Runtime, docs, and other workflow files. The neutral lists live in
  `REQUIRED_BROWSER_SUITES`. Any other change needs a fresh dispatch on master,
  and the error names the files.

So a nightly run carries over to a release whose later merges are all outside
that suite, and is re-dispatched otherwise.

## No Playwright on pull requests

Pull requests do not run Playwright. A per-PR smoke ran from 2026-10-20 to
2026-11-09 and was removed: it cost about 15 runner hours a day and slowed
merging when many PRs are open. `scripts/ci/pr-validation-workflows.test.mjs`
fails if a pull request workflow, or one it calls, runs Playwright. To check a
UI change before merging, run the `core` lane locally (see the `verify-genfeed`
skill).

## Core on master

`playwright-master-core.yml` runs the `core` tier on one runner after merges
land on master. Its concurrency group never cancels a run in progress; a newer
push replaces the pending run before it starts, so a burst of merges costs at
most two runs and the second covers the latest commit. Docs-only pushes skip it.
It is reporting only: a red run opens or comments on the issue "Playwright core
is red on master", and the next green run closes it. It never feeds
`full-suite.yml` or `release.yml`.

## Website on master

The `core` and `full` tiers drive the mocked Studio app and ignore
`playwright/e2e/tests/website/`. Those specs run in the `website` project of
`playwright-cross-app.config.ts`, which `playwright-master-website.yml` runs
against a built `apps/marketing` after merges that touch `apps/marketing/`,
`packages/`, `playwright/` or the lockfile (`bun run test:e2e:website` builds
nothing: build and start the website on port 3002 first). It follows the core
rules: no pull request runs it, a run in progress is never cancelled, it is
reporting only, a red run opens or comments on the issue "Playwright website is
red on master", and the next green run closes it. A website spec is therefore
checked after it merges, not before; run it locally for a website change.

Import `test` from `playwright/e2e/fixtures/website.fixture.ts`. It refuses video
requests, because the website's pages carry real clips from the production CDN.
A test that reads or plays a clip sets `test.use({ hasRealVideos: true })`.

## Server suites on pull requests

API E2E Full and the proactive production turn acceptance also run on pull
requests and merge groups that touch the server, and the required Tests Gate
fails unless both succeed. The Plan job decides: every change counts except one
confined to the other apps or to documentation (`appliesServerSuites` in
`scripts/ci/pr-test-plan.mjs`). The suites live in
`.github/actions/run-api-e2e-full` and
`.github/actions/run-agent-production-acceptance`, which `e2e.yml` uses too.

## API tiers and acceptance on master

`master-merge-check.yml` runs the API E2E core and full tiers and the acceptance
suites (proactive production turn, brand, context embedding) on master after
merges land. It calls `e2e.yml` with `run_api_full` on and `skip_frontend` on:
the browser is already covered by Playwright Core on Master, so no browser job
runs. The serial final runtime acceptance stays a nightly and release lane.
Concurrency works as for core on master: a run in progress is never cancelled
and a newer push replaces the pending run, so a burst of merges costs at most
two runs. Docs-only pushes skip it. It is reporting only: a red run opens or
comments on the issue "Master merge check is red" and lists the failed jobs, and
the next green run closes it. `skip_frontend` turns the E2E gate's browser
requirement into "must be skipped", so only this workflow sets it
(`scripts/ci/pr-validation-workflows.test.mjs` enforces that) and it never feeds
`full-suite.yml` or `release.yml`.

## Same-PR spec rule

A pull request that removes or rewrites UI copy, preset ids or fixture values
updates the Playwright specs, page objects and fixtures that assert them in the
same pull request. Playwright Full does not run per PR, so a stale spec would
otherwise surface on master or in the release gate.

`scripts/ci/e2e-spec-impact.mjs` enforces it inside the existing Static Checks
job (pull requests only, no extra runner, no browser). It reads the diff of
`apps/web` and `packages`, collects the string literals and JSX text the PR
removed and did not re-add in the same file, and searches `playwright/` for
them. A hit in a spec the PR did not touch fails the check, unless the same text
still ships elsewhere in the app. It matches visible copy of two or more words
and kebab or snake case ids quoted exactly, so it catches stale text and
fixtures but not a single-word label or a restructured layout; the nightly
Playwright Full run still covers those.

If a match is a false positive, add the commit trailer
`E2E-Spec-Impact: none - <why the specs are unaffected>` to any commit in the
pull request.

`scripts/ci/e2e-spec-references.mjs` covers what that check cannot see. It lists,
in the Static Checks job summary, every file under `playwright/` that mentions a
route (`apps/web/app` page, layout or route file), a test id or an API path the
pull request changed, and says whether the PR touched that file. It never fails.
Read the list before marking the PR ready: #11778 and #11783 each broke a spec
they did not touch.

## Playwright full-tier quarantines

Machine-readable list: `scripts/playwright-e2e-tiers.manifest.mjs`.

Each row records:

- `file` — repo-relative spec path
- `reason` — why it is not executed in the mocked full tier
- `owner` or `trackingIssue` — who owns the follow-up
- `reviewBy` — ISO date (`YYYY-MM-DD`) when the quarantine must be revisited

Expired quarantines fail CI. API exclusions live in
`apps/server/api/scripts/api-e2e-tiers.manifest.ts` and use the same `core` /
`full` names.


## Selection and evidence

The `PLAYWRIGHT_E2E_CORE_PATHS` list in the tier manifest owns core selection
for both the local tier CLI and the CI shard runner. Core includes smoke, core,
onboarding, the shell page-context contract and context sidebar, clips, and
Studio Generate video actions and drafts. Changed and failed-only
commands apply their Playwright filters to this same selector set. Missing files
or emptied selector directories fail before Playwright starts. The changed
command compares against `origin/master` by default.

The full tier splits its selected specs across the 8 nightly shards by recorded
duration, not by Playwright's `--shard` (which splits by test count and left one
shard nearly twice as slow). `scripts/playwright-e2e-durations.json` holds the
median test seconds per spec file; `assignSpecsToShards` places the longest
specs first on the lightest shard, and a spec with no recorded duration costs the
median. Every shard computes the same partition, so together they run exactly the
selected files, once each: no spec is skipped, quarantined or moved. To refresh
the durations, copy the `playwright-full-durations` artifact of a green nightly
over that file (or run `node scripts/playwright-e2e-tiers.mjs
--playwright-reports-dir=<dir of results.json files>
--write-durations=scripts/playwright-e2e-durations.json`). The core tier still
uses Playwright's `--shard`.

`PLAYWRIGHT_E2E_LANE_EXCLUSIONS` records specs assigned to real-auth, cross-app,
release-install, provider-twin, and Cloud execution. The `cloud` lane (`playwright/e2e/tests/cloud/`)
needs the Cloud build (test-only `NEXT_PUBLIC_GENFEED_E2E_DEPLOYMENT=cloud`, set by the
`genfeed-cloud` input of `setup-playwright-app`; production Cloud is decided by a `*.genfeed.ai` host and ignores it) because the Community-built full tier gates credit reads
behind `hasOrganizationBillingHint()`; the `e2e-cloud-billing` job of
`playwright-full-nightly.yml` runs it and counts toward the nightly verdict. The `twins` lane (`playwright/e2e/tests/twins/`) runs the real stack behind the provider twins through `scripts/twins/run-twins-e2e.mjs`; `e2e-twins.yml` runs it in the nightly and release full suite (`full-suite.yml`, required by the master SHA verdict) and on demand, never on a pull request. These are not broken-test quarantines, and their
presence does not prove that the other lane ran. Visual specs remain quarantined
until a stable baseline job and update process exist. Quarantines retain owners,
tracking issues, and expiry checks; they must not be moved into another-lane
inventory merely to hide drift.

The full-tier JSON summary separates file inventory from executed test cases.
Projects count separately; retries do not inflate execution totals. Skipped,
flaky, first-attempt failure, and global report-error counts expose regression
signal without claiming skipped tests passed. Missing or empty reports and
global teardown errors cannot produce a passed summary. A failed summary makes
the standalone nightly job fail and triggers its existing failure reporter;
it does not add the full tier as a production release dependency. Explicit report inputs
exclude default local reports so stale artifacts cannot inflate the result.

`test:e2e:routes` is a static source-reference inventory, not a coverage gate.
It counts exact canonical route references, including references in excluded
specs and page objects; parents and descendants do not receive implicit credit.
It cannot establish that navigation occurred or an assertion passed. No generated
sweep is assigned 100% coverage. The existing executed core browser/API gates
own release pass/fail. Promotion of authenticated/full journeys remains subject
to their prerequisite reliability work (#439 / #1849).
