# System notifications

System notifications are owned by this deployment's API, workers and existing
notifications service. They work without any external management application.

## Configuration

Turn on **Record system events** in Admin → Platform settings
(`/admin/platform`) to begin recording. It stores the
moment recording started (`systemEventsEnabledAt`) on the platform-settings
singleton, shared by API and workers (#5407). Off means disabled: ordinary
signup and billing continue, with no notification delivery calls. The start
time prevents historical signup floods: events that occurred earlier are never
recorded.

Add the destinations that should receive alerts through the admin API:
`POST /v1/admin/system-notifications/destinations` creates one,
`PATCH` and `DELETE` on `/destinations/:id` change or remove it, and
`POST /destinations/:id/test` sends a test message. A Discord destination is an
incoming webhook owned by your deployment; the secret URL is stored encrypted and
is never returned. Discord channel alerts that go through the bot use the channel
IDs saved in the Discord channels settings, and
`POST /discord-channels/:channel/test` checks one. API and workers use the existing
`GENFEEDAI_MICROSERVICES_NOTIFICATIONS_URL` and `GENFEEDAI_API_KEY` configuration,
just as acknowledged email delivery does. No additional receiver endpoint,
external account or event signing secret is required.

Apply the additive outbox/settings migrations before enabling recording.
Notification settings, history and retry scheduling are available through
`/v1/admin/system-notifications`, using existing super-admin and IP allowlist
requirements. Any authorized administration client can consume this JSON:API
resource. Webhook URLs and event payloads are never returned by this resource.

## Delivery

Better Auth user-created events and verified live Stripe callbacks record
minimal versioned payloads with stable event IDs in the database outbox. Billing
activity is persisted before fulfillment and duplicate suppression. Alerts
report provider activity, not a guarantee of local fulfillment.

The existing once-per-minute worker notification recovery schedule calls
`NotificationsService`, which requests acknowledged delivery through the
notifications service's authenticated internal endpoint. Its existing
`DiscordService` validates and sends to the configured incoming webhook.
The API owns delivery leases, deduplication, event filtering, history and
retries with backoff capped at one hour. Manual retry schedules the next sweep.
Disabled or unselected event types are skipped and are not replayed later.

An account deletion request stores a date on the user. The same recovery
schedule turns it into a user.deletion_requested alert, once per user, for the
destinations that select it. Nothing is deleted automatically: an operator
handles the request. Admin → Users → Standing → Deletion requested lists every
open request, whether or not an alert was delivered.

Events: user.created; user.deletion_requested; subscription.created/updated/canceled;
subscription.payment_succeeded; payment.failed; credits.purchased. Subscription
checkout is excluded as a second payment notification. Paid and zero-total
`no_payment_required` credit checkouts are supported; free redemptions are
labelled separately from payments. Stripe's endpoint must already enable these
source events, including invoice.payment_failed for failure alerts.

External delivery never runs inside signup or billing requests. Signup hook
persistence failures recover from canonical users created after the configured
start. Billing persistence failures return an error before side effects so
Stripe retries. Missing or unavailable notification services leave events pending.

Delivery is at-least-once: a crash after Discord acceptance but before the API
records success can duplicate a message. Provider failures expose no response
body or secret URL. Discord mentions and redirects are disabled.
