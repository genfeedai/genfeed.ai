# Workflow node idempotency (#2359)

## Strategy

1. **BullMQ redelivery (retry, stall, crash):** each trigger or system run is keyed by the queued job (queue, job id, creation time; plus the workflow id for triggers) on the unique `(organizationId, idempotencyKey)` of `workflow_executions`. A later delivery finds the execution and calls `continueExistingExecution` instead of creating a new one (which would re-fire publish/DM/credits). Jobs queued before this carry `priorExecutionIds` and are continued by id.

2. **Durable claims:** table `workflow_node_claims` unique on `(executionId, nodeId)`. Insert `status=running` before dispatch; on P2002 load the existing row and re-emit. Complete with `completed`/`failed` + output.

3. **Same-execution re-entry:** graph runner hydrates completed `nodeResults` from the execution row and keeps an in-process claim map.

## Publish / credit-spend nodes

| Node family | Idempotency |
|---|---|
| Publish / schedule post tools | Durable claim skips re-dispatch; post create should also be safe under existing post/approval uniqueness where present |
| Credit spend / Turbo run charge | Prefer ledger reference ids (`turbo-run:settlement`, settlement CAS); claims prevent double tool invocation |
| DM / engagement send | Durable claim is the primary guard; provider-side message ids are secondary if the vendor supports them |

Handlers must not assume “run once” without a claim row or an external idempotency key.
