# Release decisions and delivery outcomes

## Status

Proposed design, 2026-12-12. The first implementation covers batch selection, recovery inputs and web feedback. The worker and data model below are proposed.

## Product contract

A creator should be able to review a week of work, remove Tuesday's post, approve the remaining posts and close the app. A teammate opening the same release should see which revision was approved, where each item is going, what actually happened and who needs to act next. Tuesday must stay out even if the server restarts during scheduling.

The review covered the path from branded generation through review and scheduling to delivery feedback at `f20fe32d7e`. It sampled the API, MCP, web, mobile and shared contracts. It did not measure production frequency, exercise social networks or assess every generator and client.

## Findings in priority order

| Priority | Observed behavior | Evidence and consequence |
| --- | --- | --- |
| 1 | A failed decision could change a pending batch. | The [inbox](../../apps/server/api/src/collections/review-inbox/services/review-inbox-decision.service.ts) wrote exclusions before resolving the approval. A PostgreSQL test interrupted resolution and found the edited selection still stored. A second reviewer could overwrite that selection before the first won. The initial run used the request while recovery used storage. |
| 2 | Recovery needs someone to open a page. | The only production caller of [resumeStalled](../../apps/server/api/src/collections/review-inbox/services/scheduled-release-batch-approval.service.ts) is [GET batches/:approvalId](../../apps/server/api/src/collections/review-inbox/controllers/review-inbox.controller.ts). A read can create releases after two minutes. Closing the page after an interruption can leave approved work waiting. |
| 3 | Feedback conflated authorization, scheduling and publication. | The [batch hook](../../apps/web/src/features/scheduled-batches/hooks/use-scheduled-release-batch-review.ts) reported “Scheduled 0 posts” without a result. The API dropped exclusions from the in-progress view. The [preview](../../apps/web/src/components/previews/TargetPreview.tsx) reported “Published” for a TikTok Inbox receipt that the [release badge](../../apps/web/src/features/posts/shared/ReleaseTargetStateBadge.tsx) correctly called “Delivered”. |
| 4 | The phone cannot complete review. | The [protected routes](../../apps/mobile/app/%28protected%29/_layout.tsx) offer Library, Analytics and Settings. The [offline queue](../../apps/mobile/services/offline-queue.service.ts) replays HTTP requests without the authenticated request module. The app needs a scoped, version-aware decision before it can promise [mobile review](https://github.com/genfeedai/genfeed.ai/issues/6311). |

The first change addresses findings 1 and 3. It locks the pending row for the reviewed organization and arguments, records normalized exclusions and resolves the decision in one transaction. Losing or interrupted writes roll back. Both execution paths read the committed selection. Provider work stays outside the transaction. Existing pending rows receive no automatic approval.

## Design from first principles

Use a modular monolith with PostgreSQL as the authority and a separate worker process for provider calls. The consistency requirement is local to a decision, its selection and the work it authorizes. Splitting those writes across network services would require distributed recovery before a single post could be scheduled. A full event store adds replay and projection versioning without a requirement to rebuild every draft from events. Keep current records for reads and append immutable decisions and delivery attempts for history.

| Module | Interface and ownership |
| --- | --- |
| Creation | Produce a revision with ordered media, caption, provenance and validation. Keep [generation readiness](../../apps/server/api/src/services/branded-generation-receipts/branded-generation-state.util.ts) separate from permission to publish. A blocked revision exposes the reason and the edit that can resolve it. |
| Review | Accept a revision ID, expected digest, selected item IDs and decision ID. Derive actor and scope from the session. Recheck access, readiness, accounts and schedule. Persist the decision, selected IDs and outbox work atomically. Reject stale material with a comparison against the newly loaded revision. |
| Dispatch | Claim each due item using a lease. Recheck current permissions and the [version pin and scope digest](../../apps/server/api/src/publish-approvals/publish-approvals.service.ts). Use a stable key per decision, item and destination. Keep the provider receipt and fence completion by lease identity. Reconcile an ambiguous timeout before retrying any external write. |
| Delivery | Project the latest evidence per destination into a shared outcome, timestamp, reason and allowed next actions. Return it to web, mobile and MCP. Localize the wording in each client. Reads have no scheduling side effects. |

Keep a draft editable. Material edits create another revision and require their own decision. An approval authorizes a particular action on a revision. It never certifies that a provider accepted or published anything. The release page should retain the reviewed snapshot alongside the current draft when they differ.

| Evidence | What the creator sees | Next action |
| --- | --- | --- |
| Approval committed, no result yet | Scheduling, with the selected count and excluded rows intact | Wait or refresh |
| Release IDs and future times recorded | Scheduled per account, with timezone | Inspect calendar or cancel where supported |
| Provider accepted an inbox upload | Delivered to TikTok Inbox | Finish in TikTok |
| Confirmed publication | Published with the provider link when available | View post |
| Some destinations failed | Separate successes and failures with reasons | Retry only eligible failures |
| Provider response lost | Checking delivery | Reconcile before resubmission |

## Migration and acceptance

1. **Commit the selection with the decision.** Keep original batch positions stable for [release keys](../../apps/server/api/src/collections/post-groups/services/post-group-batch.service.ts). The [PostgreSQL regression](../../apps/server/api/src/collections/review-inbox/services/scheduled-release-batch-approval.postgres.spec.ts) covers interrupted resolution, contending decisions and recovery. The [preview](../../apps/web/src/components/previews/TargetPreview.test.tsx) and [batch feedback](../../apps/web/src/features/scheduled-batches/hooks/use-scheduled-release-batch-review.test.ts) tests cover user-visible evidence.
2. **Move recovery out of GET.** Persist a work item with the decision and use the existing worker runtime to drain it. Initially compare eligible jobs without dispatch. Cut over to one active executor, retire GET recovery and test a crash before enqueue, after provider acceptance and before final recording with every client closed. Preserve the same keys on rollback and reconcile claimed work before restarting an executor.
3. **Replace positional selections with immutable revision and item IDs.** Preserve historical decisions as recorded. Require fresh review if the original material cannot be identified. Change one caption, asset version, credential or time in a fixture and verify that the old grant cannot dispatch it. Exercise cross-brand denial, permission revocation and duplicate submission.
4. **Share the delivery projection.** Run the same fixtures through the API, web, MCP and mobile. Include mixed live and inbox targets and imported posts with publication dates. Retire client heuristics after matching every outcome. Show offline decisions as pending until the server confirms the same actor, brand and revision. Never replay a decision under a new session without revalidation.

Track age of approved work without a result, attempts per stable key, unknown provider outcomes and mismatches between receipts and visible status. Any removed item dispatched, duplicate external post or false publication claim stops rollout. Retain the [deployment boundaries](../architecture.md) for Community export and managed publishing.
