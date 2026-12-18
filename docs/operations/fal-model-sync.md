# Fal model contract synchronization

Genfeed synchronizes Fal model OpenAPI contracts and account-specific pricing
from the workers service every day at 07:00 UTC. The job uses the workers
process `FAL_API_KEY`: Genfeed SaaS supplies its platform worker key; Community
operators may configure their own key in the deployment environment.

Synchronization refreshes the Fal endpoints already in the model registry. It
also drafts active image and video endpoints that Fal updated in the last 7
days, at most 25 per run. A draft stays inactive until an operator approves it.
To list another Fal model, or one sooner, run Fetch now for its endpoint
(`genfeed admin models fetch fal <endpoint> --category <category>`), then approve
it (`genfeed admin models approve <key>`). Endpoints are requested ten at a
time, the most Fal accepts with OpenAPI expansion. An endpoint Fal cannot
address by its exact id is recorded as `model_fetch_failed`.

Synchronization is deliberately review-gated:

- changed endpoints keep charging their reviewed rate while the candidate
  contract awaits operator review;
- unsupported schemas, currencies, unmapped conditional prices, and billing units are
  quarantined and cannot be approved;
- a draft whose price list cannot state every rate is priced from Fal's estimate
  endpoint instead (see [Estimated rates](#estimated-rates));
- a failed synchronization records freshness failure state without replacing
  the last reviewed schema family or price;
- raw OpenAPI and commercial pricing snapshots stay in the private provider
  contract table and are not returned by model serializers.

## Immediate post-deployment synchronization

After deploying the migration and workers image, an infrastructure operator can
run the compiled one-shot command inside the workers container/task:

```bash
bun --filter @genfeedai/workers sync:fal-models
```

Run it in the same network and environment as the workers service, with
`DATABASE_URL` and `FAL_API_KEY` configured. The command requires an explicit
live flag internally, opens no HTTP listener, accepts no tenant or user input,
and exits non-zero if any endpoint fails. It logs aggregate counts only; it does
not print credentials, raw schemas, account pricing, or provider response
bodies.

Review candidate models through the existing protected model-registry operator
flow. Approval promotes only a supported pending contract and copies its
reviewed adapter family and billable mapping onto the model. Quarantined
contracts remain inactive until code adds an explicit supported mapping and a
subsequent synchronization produces a reviewable candidate.

### Estimated rates

Fal's price list states one flat price for many endpoints that charge by
resolution or audio. For a draft held for that reason, the synchronization asks
`POST /v1/models/pricing/estimate` for one request per pricing option and drafts
the rates it returns. Estimates are free and generate nothing. The draft still
waits for operator approval, and a model approved from estimates is compared
with fresh estimates on every later run.

The draft stays quarantined, with the reason in `unsupportedReason`, when Fal has
no estimate for the endpoint or when the answer is one our quotes cannot
reproduce: several charges, a minimum charge, an unknown unit or dimension, or a
quantity that differs from ours. The schema family must be supported first.

Only required inputs and pricing options are sent. Before approving, check the
endpoint's Fal page for optional inputs that add a charge, such as reference
images, because an estimate does not show them.

### Seedance

Seedance has an explicit native video-token mapping, including conditional
resolution/audio tariffs and reference-video billing. Its authenticated base
observation must match the dated reviewed terms. See the
[Seedance import and runtime constraints](../media-provider-import.md#seedance-family)
before enabling its task endpoints. Importing all endpoints does not authorize
unknown automatic quantities or resolve conflicting draft-completion prices.

The one-shot does not replace the weekly cron; it exists for the first run after
deployment or for an operator-controlled retry after correcting configuration.
