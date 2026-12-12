# Content evals

## Assessment availability

An unavailable judge is not a low-quality artifact. The lightweight scorer
throws when its provider, source or frame extraction is unavailable; tagging
clears a stale score and leaves the ingredient `UNRATED`. Audio requests must
use an audio-capable path and never reach an image-only judge. Workspace task
assessments record `assessmentState: unavailable`, a null score and a request
for review instead of estimating quality from text length.

Still-frame video scores cover visible composition, branding and consistency
at the sampled timestamps. They do not establish audio quality, lip sync,
continuous motion, pacing or retention. Generation receipts report unavailable
border/end-frame measurements explicitly and preserve measured loudness
failures. An unavailable check cannot contribute to a passed verdict.

Audience metrics retain their own units and missing values. An editorial
engagement score has no calibrated mapping to observed engagement counts, so
the performance projection does not compute prediction accuracy from their
difference. Human calibration and controlled audience comparisons remain
separate evidence requirements.

`scripts/content-eval` measures generated content against the org and brand
context it was generated with. It is separate from `scripts/agent-eval`, which
checks agent task contracts and assesses no model quality.

## What is tested, and what it costs

| Layer | What it proves | Model calls | Where it runs |
| --- | --- | --- | --- |
| Generation-type registry (`context-coverage/generation-types.ts`) | Every `GenerationType`, `ContentType` and `IngredientCategory` member has a row saying how brand context reaches its prompt, and the source file still does it. A fixed gap or a new type fails until the row is updated. | none | `bun run test:executable-contracts` (PR gate) |
| Context injection (`context-coverage/context-injection.test.ts`) | For every harness content kind and surface, the org directive, brand voice, guardrails, criteria and examples are in the formatted prompt, and a second tenant's context never is. Uses the real `buildHarnessInput`, built-in packs and `formatHarnessBrief`. | none | same |
| Smoke (`smoke/`) | Text kinds as raw prompt vs org + brand guidance on the production text model with two cross-family judges, plus the public benchmark's image and video tasks through the product API. | stub or live | `.github/workflows/content-eval-smoke.yml` |
| Skill A/B (`--suite=skill-ab`) | Two or more skills, or a skill against no skill, on one model and one fixture: the same brief and brand rules, only the skill in the system prompt differs. | stub or live | by hand |
| Judge calibration, ladder, harness A/B, media ladder | The older suites under `--suite=`. See the header of `run.ts`. | stub or live | by hand |

## Smoke run

```bash
bun run eval:content:smoke -- --max-credits=600            # stub, free
bun run eval:content:smoke -- --max-credits=300 --dispatcher=live
```

- `--max-credits` is required. 1 credit is $0.01. The plan splits the cap
  across cells (text 10%, image 40%, video 50%, renormalised over the cells
  you select), and each suite aborts with a partial report at its own share, so
  the run can never spend more than the cap. Below 20 credits the run is
  refused.
- `--mediums=text,image,video` selects cells. The nightly lane runs `text`.
- `--text-mode=product` runs the text cell through the product instead of the
  harness's own prompt (`--suite=product-ab`). The baseline sends the raw prompt to
  the production text model. The challenger sends the same prompt through
  the product route for that kind (below) with the eval org's key and the
  Kelder brand, so the brand kit, harness brief, receipt and credit ledger run
  as for a customer. Two cross-family judges and the same deterministic checks
  evaluate both arms. The summary compares them by content kind. Each product
  call is reserved (5 credits) against the cell's cap before it is made and
  charged from the org's balance change afterwards (the reservation if the
  balance cannot be read); a row whose product model shares a family with a
  judge is voided. Routes by kind (`PRODUCT_TEXT_ROUTES` in
  `text/product-generation.ts`):

  | kind | product route |
  | --- | --- |
  | `social-post`, `linkedin-post` | `POST /posts/draft-generations` (branded, receipt-backed draft) |
  | `thread` | that draft as the opener, then `POST /posts/:id/thread-drafts` for the replies, as the app builds an X thread. The thread-drafts step expands the opener and does not itself read the brand kit. |
  | `reply` | `POST /reply-bot-configs/author-reply/draft` with the row's `input.comment`. Not metered by the credit ledger, so each call is charged the reservation. Needs the `reply_bot` flag on the eval org. |
  | `article`, `linkedin-article` | `POST /articles/generations` (one article; `linkedin-article` adds the `linkedin-article` category). Credit-metered. Needs article generation enabled on the eval org. |
  | `newsletter` | `POST /newsletters/generate-draft` with the row prompt as the topic (200 characters at most). Not metered by the credit ledger, so each call is charged the reservation. The route takes no brand id and writes for the eval API key's default brand, which must be the Kelder brand. |

  The thread route needs the `publishing` flag on the eval org. The other two
  kinds (ad-copy, script) have no product route a fixture row can reach: scripts
  are written by the agent chat tool and ad packs start from a researched ad id.
  The summary names them as not measured through the product. Add a route by
  extending `PRODUCT_TEXT_ROUTES` and the port. A live
  product text cell needs the three variables below and is `skipped` without
  them.
- Live image and video cells need `CONTENT_EVAL_GENFEED_API_URL`,
  `CONTENT_EVAL_GENFEED_API_KEY` and `CONTENT_EVAL_KELDER_BRAND_ID` (an
  eval-org API key and the synthetic Kelder brand). Without them a cell is
  reported `skipped`, never passed; add `--require-all=true` to fail on it.
- The text fixture is `apps/server/api/test/fixtures/content-evals/smoke/text.synthetic.jsonl`:
  two rows for each smoke text kind, all fictional KELDER data. Real-brand rows
  stay in the private `genfeedai/harness` repo (`CONTENT_EVAL_PRIVATE_FIXTURES`).

## QA task cards

QA runners (the Grok bot, Codex) generate through the product's own surfaces,
where the smoke run cannot reach (Agent chat, Studio, ad copy, scripts). A card
is the task prompt only, in
`apps/server/api/test/fixtures/content-evals/qa/cards.synthetic.jsonl`. It
points at a smoke text row (`smoke:<rowId>`) or a pinned benchmark image task
(`bench:<taskId>@<version>`) and must equal that prompt verbatim. Brand facts
never go in the prompt: the brand comes from the product, and the proof is the
generation receipt.

For each card the runner records a capture (card id, receipt, asset id, model,
credits, and the text for text kinds), then:

```bash
bun run eval:content:qa                                  # cards still match their fixtures
bun run eval:content:qa -- --captures=<file> --out=<md>  # score a run, no model call
```

Every text capture first runs an `is-a-post` check (a minimum length, no refusal
or commentary), because the onboarding output audit found most first drafts
saved and shown at about nine tokens. Onboarding has its own cards
(`onboarding-cards.synthetic.jsonl`, one per onboarding output) that the runner
executes as each signup scenario: work email with a real site, personal email
with a pasted link, no link, a brand with no saved offers, and scan failed with
the context form. Their
checks read what the runner captured off the screens: saved facts found on the
scanned page, a voice that is not the generic fallback, a draft that names the
brand context, a platform draft that is not the X draft reworded, and a
shortened draft that keeps the idea. Word-overlap thresholds are first guesses,
not calibrated.

A capture is `pass`, `fail`, `context-missing` (no receipt, or no approved
Brand OS revision on it) or `blocked`. Text also runs the fixture row's
deterministic checks; images have none yet. The summary carries counts, context
proof rate and credits only. It holds no judge or human score here: quality
scores come from the product's own scorer (`ContentQualityScorerService`,
reached through the `/evaluations` endpoints), recorded next to the capture
rather than rebuilt in this runner. Keep the full captures off repo and post
only the summary.

A card with no `fixtureRef` is standalone: its prompt is its own source of truth
and only the `is-a-post` check and context proof apply. A private card set, such
as the Genfeed-branded cards kept in the private `genfeedai/evals` repo, loads
with `--cards=<file>`:

```bash
bun run eval:content:qa -- --cards=<cards.jsonl> --captures=<file> --out=<md>
```

## Skill A/B

`--suite=skill-ab` answers "which skill makes the model write the better
artifact". Each arm is a local skill directory, so a skill pack that is not ours
is read from a checkout and never copied into this repository.

```bash
bun run eval:content -- --suite=skill-ab \
  --fixture=apps/server/api/test/fixtures/content-evals/skill-ab/video-composition.synthetic.jsonl \
  --models=<one model key> --judge=<cross-family judge> --max-credits=<n> \
  --skill-arms=ours=<dir of a skill>,other=<dir of another skill>,none --repeats=3
```

- `--skill-arms` takes two or more `label=<skill dir>` arms, baseline first;
  every other arm is judged against the baseline. The bare label `none` is the
  control: the same brand rules with no skill.
- A skill is read as the product injects one: the `SKILL.md` body without its
  frontmatter, cut at 24,000 characters. Files it links to are not loaded, so
  the arm measures the instructions in context when the skill triggers.
- One `--models` key serves every arm. Every arm gets the same output limit
  (4096 tokens, more than the other text suites, because the answer is a whole
  composition or storyboard). A cut-off answer is voided, not scored.
- The judge scores the written artifact against the brief and brand guidance
  (`content-quality-v1`) and the deterministic brief checks run as usual. It does
  not render the artifact, so it cannot see a composition that parses but plays
  badly. A render-and-judge lane would reuse the media suite's frame judge and is
  a separate suite.
- `--repeats` (1 to 10) adds the noise section: a winner is named only when the
  paired interval clears zero.
- The fixture `skill-ab/video-composition.synthetic.jsonl` is six fictional
  KELDER rows (teaser, explainer, title card, captions, storyboard) in the lane
  where video skills overlap. The prompts do not name a framework: the skill
  decides how the composition is built.

## Noise-aware reports

Every ladder and harness A/B report carries a `noise` section, so a score gap
is never read without its variance.

```bash
bun run eval:content -- --suite=ladder --fixture=<jsonl> --models=<baseline>,<challenger> \
  --judge=<key> --max-credits=<n> --repeats=3
```

- `--repeats` (1 to 10, ladder and harness A/B only) answers each case that
  many times per contestant, each repeat with its own generation seed. Repeats of
  one case are averaged first, so the interval is over cases: more repeats
  tighten the per-case score, not the number of independent prompts.
- Per contestant: mean, 95% t-interval, and the pooled repeat sd.
- Per challenger: a paired difference against the baseline. A winner is named
  only when the whole interval is on one side of zero; otherwise the verdict is
  `within-noise` with no winner, and with fewer than two paired cases it is
  `insufficient-data`.
- Diagnostics: a baseline at or above 95% warns (no headroom; compare cost at
  parity); a case that fails in every repeat for every contestant is flagged as a
  suspected task or grader defect; generation and judging failures and timeouts
  are counted apart and never enter the scores; with `--repeats` above 1, six
  outputs are graded a second time and the share whose accept verdict changed is
  reported (their judge calls count against the cap, not against a contestant).
- A repeat count whose projected spend (every generation at its token cap, a few
  hundred tokens per judge verdict) exceeds `--max-credits` is refused before the
  first provider call. The ledger still stops a run at the cap.
- Not covered: cut-off output is not detected separately.

## CI

`content-eval-smoke.yml` has two lanes and is never a release gate.

- **Deterministic** (free, every trigger): harness tests, `genfeedai/benchmark`
  validation and ladder recompute, proof that the pinned media task pack
  matches the benchmark checkout, and a stub run of every cell, including the
  product-mode text cell.
- **Live** (paid): a manual check. Run it with `workflow_dispatch` and
  `dispatcher=live`; it never runs after a Release. It also runs nightly only
  when the repository variable `CONTENT_EVAL_NIGHTLY=true` (text only, a third
  of the cap). It never spends without `CONTENT_EVAL_MAX_CREDITS` and the
  `CONTENT_EVAL_OPENROUTER_API_KEY` secret: a dispatch fails when either is
  missing, and the opt-in nightly skips with a notice (no provider call). The
  dispatch takes a `text_mode` input (`harness` or `product`).

Repository settings the live lane reads: variable `CONTENT_EVAL_MAX_CREDITS`,
secret `CONTENT_EVAL_OPENROUTER_API_KEY`, and for media cells variables
`CONTENT_EVAL_GENFEED_API_URL`, `CONTENT_EVAL_KELDER_BRAND_ID` and secret
`CONTENT_EVAL_GENFEED_API_KEY`.

Optional secrets `CONTENT_EVAL_OPENAI_API_KEY` and
`CONTENT_EVAL_ANTHROPIC_API_KEY` send `openai/*` and `anthropic/*` calls
straight to that provider and bill that key. Without them those calls go through
OpenRouter. The credit cap applies either way; a direct call is priced from the
model catalogue because the provider reports no cost.

## Adding a generation type

1. Add a row to `GENERATION_TYPES` with the enum members it covers, the file
   and marker that compose brand context, and `path`.
2. A type that does not compose brand context is a `GAP:` row (`none` or
   `brand-voice-summary`). The test fails when the gap is later fixed, which is
   the prompt to promote the row to `harness` or `generation-brief`.
3. For a text kind, add two rows to the smoke fixture. For image or video, the
   existing media cells cover it.

## Offline media calibration

Text calibration cannot validate vision judges. The media ladder accepts only a
`media-human-calibration` summary whose medium, judge panel, actual model versions,
rubric, preprocessing and scoring-surface digest match. Stub, aborted, stale and
incomplete evidence remains informational. Frame-only video judgments leave the
complete rubric unassessed and cannot approve a video, even when its stills look
good. Existing benchmark/public vote contracts are unchanged.

Generate the existing pair-rating sheet, then have two independent reviewers
inspect the artifacts in the shown order. Keep captures and signed URLs out of
shared reports. A rated row identifies its run, match, task and ordered artifact
references; it records `humanChoice`, `split` (`calibration` or `holdout`),
`independentRatings` (`reviewerId`, `choice`), and `severeDefects` for A and B.
Record `isAdjudicated` when resolving disagreement. A task must stay in one split.
Reviewers must see neither model labels nor each other's choices before rating.
The current agreement calculation requires a consistent pair of raters.

```bash
bun scripts/content-eval/media/calibration.ts \
  --reports=original.json,reversed.json --ratings=human-ratings.json \
  --out=media-calibration-summary.json
```

This command reads files only. It reports human inter-rater kappa, per-judge and
panel agreement/kappa, missing panels, severe-defect false approvals and actual
reversed-order consistency. Reversals must use the same artifacts; a model's
frequency of choosing A is not a position-bias estimate. Repeats do not multiply
independent held-out evidence. Duplicate labels and artifact/order mismatches fail.
The output contains aggregate metrics and an evidence digest, not media URLs,
reviewer IDs, prompts or raw ratings. Raw files retain their original privacy scope.

The initial project targets are 50 held-out image tasks or 20 video tasks,
kappa >= .6, 20 reversed pairs with flip rate <= .05, and at least five severe
examples with no false approval. Human agreement must also reach .6. These are
provisional project targets, not industry standards or evidence of rare-defect
safety. A zero observed escape rate with five severe examples has wide uncertainty.
Review sample size, slices, raters and thresholds before any consequential gate.
The summary does not activate a production gate or authorize paid runs.

The text calibration bridge now uses production free-text decoding and the same
payload parser, including persuasion. Production schema, prompt assembly,
calibration bridge and sensory preprocessing are pinned by the scoring-surface
lock; editing them requires a deliberate lock update and fresh calibration evidence.
The synthetic tests prove mechanics, not perceptual accuracy. Paid evidence and
human labels remain held under #4921/#4924.

## Offline baseline comparison

```bash
bun scripts/content-eval/compare.ts --baseline=baseline.json \
  --candidate=candidate.json --tolerance=0.02 --out=comparison.json
```

This reads existing reports without model calls. Supply a tolerance deliberately
on the 0–1 score scale; the example is not a recommended universal margin.
The comparison requires the same fixtures, rubric, suite, judge versions/providers
and decoding settings, contestant/case coverage and repeat matrix. Missing cases
are not dropped, and stub/aborted reports cannot establish non-regression.

Repeats and contestants are averaged within a fixture before the paired 95%
Student-t interval is computed. Content-kind and contestant slices also have to
clear the margin, so a pooled result cannot hide a measured slice regression.
Intervals need at least two independent cases and assume representative cases;
a small or correlated fixture is not broad evidence. Failure and rejection counts
remain separate. Unavailable scores remain missing rather than zero.

Exit 0 means the lower interval bound clears the non-inferiority margin; exit 1
means a comparable score/failure regression; exit 2 means inconclusive evidence or
invalid input. An overlapping interval is inconclusive, never a passing “within
noise” result. Output contains aggregate metrics and source digests, not prompts
or media. The command does not create a baseline, schedule paid runs or activate a
release gate. Selecting a representative live baseline remains held.

The [content evaluation audit](content-evaluation-audit.md) maps these checks to
industry methods and distinguishes implemented software from remaining evidence.
