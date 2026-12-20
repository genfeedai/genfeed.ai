# Twins

Local twins of third-party providers, so a change can be proven end to end with every provider replaced by a server that keeps state, answers like the real API and records each call. Epic: [#12039](https://github.com/genfeedai/genfeed.ai/issues/12039). Test infrastructure only: no production code imports this package.

## How it works

The engine starts a TLS-intercepting proxy ([Mockttp](https://github.com/httptoolkit/mockttp)) with a generated test CA. It sends each request to the twin that serves the request's host. Twins are [`emulate`](https://github.com/vercel-labs/emulate) emulators: the ones it ships (Stripe, Resend, Slack, S3, AI and others) through `defineBuiltInTwin`, and the gaps written here through `defineTwin`. The app is not changed. It is started with the environment the engine prints.

```bash
bun run twins                      # prints the environment, then keeps running
curl <control url>/journal         # every request, with the twin that answered
curl -X POST <control url>/reset   # clear every twin's state and the journal
```

## Twins

| Twin | Hosts | Covers |
| --- | --- | --- |
| `stripe` | `api.stripe.com`, `checkout.stripe.com`, `billing.stripe.com` | The 16 call sites the app uses: customers (create, retrieve, search), prices, promotion codes, Checkout in payment, subscription and setup mode with a hosted page to pay, decline or expire, subscriptions (retrieve, cancel at period end, price swap), upcoming-invoice preview and its lines, invoice payments, payment intents with balance transactions, charges, billing portal, and webhooks signed with `Stripe-Signature`. |
| `llm` | `openrouter.ai`, `api.openai.com`, `api.anthropic.com` | Chat Completions, Responses and Anthropic Messages (streaming, tool calls, errors, stalls), embeddings, generation lookup with cost, provider-shaped model lists and key checks. |
| `replicate` | `api.replicate.com` | Predictions (create from a model or a version, get, cancel). A prediction finishes by itself after about 300 ms with a fixture URL and posts a webhook signed the way the SDK checks it. `twin-fail` in the input ends in an error, `twin-slow` stays processing for a minute. Printed: `REPLICATE_WEBHOOK_SIGNING_SECRET`. |
| `voyager` | `api.voyager.so` | Media jobs (create with `Prefer: wait` and `Idempotency-Key`, get with `?wait=`, cancel) and the account read the key check uses. A job finishes by itself after about 300 ms with a fixture URL. `twin-fail` in the input ends in a retryable error, `twin-policy` in `content_policy`, `twin-slow` stays running for a minute. No webhooks: the app polls. |
| `beatapi` | `api.beatapi.io`, `beatapi.io` | Video task submission and polling. A prompt containing `twin-fail` returns a terminal failure. |
| `fliq` | `api.letsfliq.com`, `letsfliq.com` | Seedance video tasks (create, get) and Seedream image generations. A task finishes by itself after about 300 ms with a fixture video link; an image answers in the same call. `twin-fail` in the request ends a task in `failed` and fails an image. No callbacks: the app polls. |
| `news-feeds` | The publishers in the API's `built-in-news-feeds.ts` | RSS 2.0 on each catalog feed, with stories 1 hour, 3 days and 20 days old. The API reads feeds through `safeFetch`, which connects to the address it checked and ignores the proxy, so an API started with the twins still reads the real publishers. Only a client that uses the proxy reaches this twin. |
| `turnstile` | `challenges.cloudflare.com` | Turnstile's server check (`siteverify`): any token passes, one that starts with `twin-invalid` fails. |
| `messenger` | `m.me` | The link that opens a Messenger chat with a Page: it answers with the Page and the `ref` the app receives when the person starts. Sending goes through `graph.facebook.com`, which this twin does not serve. |
| `twilio` | `api.twilio.com`, `content.twilio.com`, `messaging.twilio.com`, `wa.me` | WhatsApp through Twilio: send a message (text, media or a stored one with its values), read it back, store a message with reply buttons, show "typing". A `wa.me` link answers with the text it puts in the chat box. A token that starts with `twin-invalid` is refused. It never writes to the app's webhook. |
| `storage` | `*.amazonaws.com`, `cdn.genfeed.ai` | S3 and the CDN in front of it: put (also multipart), get with ranges, head, copy, delete, list. Any bucket works without being created; the CDN host serves the `cdn.genfeed.ai` bucket read only, so a stored URL resolves to the uploaded bytes. The files service downloads straight to the address in a URL and the AWS SDK ignores the proxy, so the twin also listens on loopback ports (`4713` for the CDN, `4714` for S3) and prints `GENFEEDAI_CDN_URL` and `AWS_ENDPOINT_URL_S3` to match. |

### Stripe

`emulate` ships a Stripe emulator, but it returns route-level 404s for subscription retrieve and update, invoice lines and preview, billing portal and promotion codes, and its state cannot be extended by routes. So the Stripe twin is written here as one store, so a checkout, its subscription, invoice and payment stay consistent.

Start the API with the twin's prices and secret, and send its webhooks to the real route:

```bash
bun run twins -- --api-origin http://127.0.0.1:3010
# export STRIPE_WEBHOOK_SIGNING_SECRET=...   (made at start and printed with the rest of the environment)
# export STRIPE_PRICE_SUBSCRIPTION_PRO_MONTHLY="price_twinProMonthly"   (every price variable is printed too; default-catalog.ts lists them)
```

A checkout `url` opens the twin's page. Pay, decline or expire there; the real webhook handler then receives the events. `POST https://api.stripe.com/__twin/events/<id>/redeliver` sends an event again, to prove idempotency.

The Stripe SDK ignores `HTTPS_PROXY` by itself. The app's client routes through it when `NODE_USE_ENV_PROXY` is set ([#12192](https://github.com/genfeedai/genfeed.ai/pull/12192)); a spec that calls the SDK directly passes `createProxyAgent(engine)` from `src/testing/proxy-agent.ts` as `httpAgent`.

### LLM

`emulate`'s AI service answers the chat shapes from scripted rules. It has no embeddings route, no `GET /api/v1/generation`, and no provider-shaped model list or key check, so the `llm` twin adds those in front of it and replaces the local patch of `openrouter.service.ts` that walks used to need. The app's own transport (`@nestjs/axios`) reaches it through `HTTPS_PROXY` with no code change.

A turn is scripted by a trigger word in the latest user message:

| Word | Reply |
| --- | --- |
| `twin-hello` | `Hello from the twin.` |
| `twin-fail` | `500` with the provider's error body, so credits stay unspent |
| `twin-rate-limit` | `429` with `retry-after: 1` |
| `twin-hold` | The reply starts after 120 seconds; Stop cancels it and the call record shows `client_aborted` |

Any other message is echoed. For a tool call or anything else, replace the rules for the run; `engine.reset()` puts the trigger words back:

```bash
curl -X PUT https://openrouter.ai/__twin/script -H 'content-type: application/json' -d '{
  "rules": [{
    "id": "weather", "match": { "textContains": "weather", "tool": "get_weather", "hasToolResult": false },
    "reply": [{ "type": "tool_call", "name": "get_weather", "arguments": { "city": "Paris" } }]
  }]
}'
curl https://openrouter.ai/__twin/calls   # every request the twin answered, with the rule that matched
```

The script keeps the trigger words unless `replaceDefaults` is `true`. Rule fields are those of [`emulate`'s AI rules](https://github.com/vercel-labs/emulate#ai-api).

- Embeddings are a unit vector derived from the text (1024 values, the app's `CONTEXT_EMBEDDING_DIMENSION`, or `dimensions`). The same text gets the same vector; it is not a semantic embedding, so retrieval quality is not tested.
- A generation costs `COST_PER_TOKEN_USD` (one millionth of a dollar) a token, read back by `GET /api/v1/generation?id=` the way the app reads OpenRouter's account cost.
- A key that starts with `twin-invalid` is refused with the provider's own `401` body, so BYOK validation can be failed.

## Strict mode

- A host with no twin answers `599` and shows in the journal with `twin: null`.
- A written twin answers `599` for a path it has no route for. A route that returns `404` for a missing resource keeps it.
- Built-in `emulate` services answer their own 404 for an unrouted path, so the engine cannot tell it from a missing resource.

## Writing a twin

```ts
export const stripeTwin = defineTwin({
  name: 'stripe',
  hosts: ['api.stripe.com'],
  state: () => ({ customers: [] }),
  routes({ app, state }) {
    app.get('/v1/customers/:id', (c) => /* ... */);
  },
});
```

Add it to `src/registry.ts`, and delete its hosts from `scripts/architecture/provider-hosts.baseline.json` (`bun run check:provider-hosts`): a host the app calls must have a twin or a baseline reason, and a baselined host a twin now serves fails the check. The twin sees the provider host the app called in `x-forwarded-host`. Hosts that match a wildcard (`*.example.com`) lose to an exact host.

## Fake keys

No key-shaped literal goes in source. `packages/utils/test-secrets/fake-secrets.ts` makes Stripe keys, webhook secrets and ids in the provider's shape when a run starts, and the twins CLI makes its webhook secret the same way. A literal trips the secret scan and stays in a pull request's history after it is removed.

## Fixtures

Files in `fixtures/media` are served on `https://media.example.com/`. Fixtures are committed to a public repository and hold seeded data only. `bun run check:twin-fixtures` fails on a token, key, real email or production hostname, with the same rules as the e2e recordings, including `api_key=value` lines in text files. Binary media (images, audio, video) is not scanned: keep it to seeded content.

## Not on pull requests

The twin suite runs on the nightly run, the release gate and on demand, never on a pull request ([#12045](https://github.com/genfeedai/genfeed.ai/issues/12045)).
