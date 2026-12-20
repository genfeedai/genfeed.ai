# Wide-event logging

Every backend request and queue job emits **one** structured event when it finishes. The event
carries everything the unit of work learned, so a question like "which checkout failures hit
enterprise orgs on the new model this hour?" is a query, not a grep. The approach is
[Boris Tane's "Logging sucks"](https://loggingsucks.com): log what happened to the request, not
what the code is doing.

## What emits an event

| Surface | Where it is installed | Event |
| --- | --- | --- |
| API (`apps/server/api`) | `createWideEventMiddleware` in `main.ts`, before CORS, rate limiting and auth | `kind: "http"` |
| files, notifications, mcp, discord, slack, telegram | `setupServiceShell({ wideEventSink })` (`runService` passes it) | `kind: "http"` |
| workers and files queue processors (every cron runs as a scheduled job) | `installWideEventJobInstrumentation` hooks `@nestjs/bullmq`'s `ProcessorDecoratorService` | `kind: "job"` |

Health probes (`/health`, `/v1/health/*`) never emit.

## Fields

Always present: `timestamp`, `kind`, `request_id`, `trace_id`, `span_id`, `service`, `duration_ms`,
`outcome` (`success` | `client_error` | `error`) and `sample_rate`. Present when known: `version`,
`environment`, `deployment_id`, `region`, `parent_span_id`.

- HTTP: `method`, `path` (no query string), `route` (the matched pattern, for example
  `/v1/posts/:id`), `status_code`, `user_agent`, `client_aborted`, `client_ip` (Express `request.ip`,
  which honours the trusted proxy hop) and `security_event` (see below).
- Job: `job.queue`, `job.name`, `job.id`, `job.attempt`, `job.max_attempts`. The job payload is never logged.
- Business context, read after the guards ran: `user.id`, `user.subscription_tier`,
  `user.is_super_admin`, `organization.id`, `brand.id`, `auth_method`, `api_key.id`, `action_origin`.
  Jobs take `user.id`, `organization.id` and `brand.id` from the payload when it carries them.
- Performance: `database.query_count`, `database.query_duration_ms`, `database.slow_queries`
  (when `API_QUERY_METRICS` is on), `memory` on slow requests, `performance_severity`.
- Process: `runtime.event_loop_lag_max_ms`, the largest delay of a 50 ms event-loop probe while the
  request ran (API only). A slow request with a high value waited on a blocked process, not on a
  slow dependency.
- Failures: `error.type`, `error.message`, `error.code`, `error.status`, `error.stack` (bounded).

Output goes through `redactSensitiveValue`, so keys such as `token`, `apiKey` and `authorization`
are replaced. Do not name a bucket `session` or `token`.

## Adding context

```ts
import { enrichWideEvent } from '@libs/logger/wide-event/wide-event.context';

enrichWideEvent({ generation: { model: 'veo-3.1', provider: 'fal', credits: 40 } });
```

Buckets merge one level deep, `undefined` never overwrites, and the call is a no-op outside a
request or job. Use snake_case, keep one bucket per concept, and put ids and enums in the event
rather than free text. Do not log a line to say what you just did: enrich instead.

## Security events

`security_event` is set on a rejected request so one query finds every attempt: `auth_failed` (401),
`access_denied` (403), `rate_limited` (429), `webhook_signature_invalid` (a 401 or 403 on
`/webhooks/*`, and a Stripe signature failure), `admin_access_refused` and
`outbound_destination_blocked` (the server-side URL guard). Code that knows more than the status
calls `markSecurityEvent` (`wide-event.security.ts`); the first mark wins.

Security events are always kept, within a budget: one address writes at most 30 per minute and one
process at most 300, so a flood of rejected requests cannot flood the logs. The next event that fits
carries `suppressed_security_events`, the number dropped before it. Metric filters in
`infra/tofu/hosted-saas/security-logging.tf` count 401, 403, 429 and `security_event` lines for the
alarms, so a counted burst is a lower bound.

Security events are warnings, so they do not reach Sentry one by one. The request middleware counts
signed webhook deliveries that are rejected (`wide-event.webhook-rejection.ts`): three on one route
within 24 hours log one error, which opens one Sentry issue per route. A request that carries no
signature or callback token is a probe and never counts.

## Tail sampling

The decision is made after the work finished (`wide-event.sampling.ts`):

- Security events: kept in full within the budget above.
- Always kept: `outcome: "error"`, caller errors other than 404 and 429 (401, 403 and 400 stay
  visible), requests over 1 s, jobs over 120 s, enterprise organizations and super admins.
- Everything else is kept at 5%.

Kept events carry `sample_rate` (`1`, or `0.05`). Weight counts by `1 / sample_rate` when you
aggregate, otherwise success volume is under-counted twentyfold.

## Output

In `NODE_ENV=production` wide events print as one JSON object per line. Locally they use the
readable Nest console format. Non-wide log lines are unchanged.

## Trace identity

`resolveTraceContext` (`wide-event.trace.ts`) is the only place trace identity is decided. It continues
an incoming W3C `traceparent` (new span id, `parent_span_id` set to the caller's span) or starts a
new trace, and honours a well-formed `x-request-id`. The response always echoes `x-request-id`.
When OpenTelemetry tracing lands, resolve `trace_id` and `span_id` from the active span in that one
function so spans and wide events share ids.
