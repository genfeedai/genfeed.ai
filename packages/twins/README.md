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

### Stripe

`emulate` ships a Stripe emulator, but it returns route-level 404s for subscription retrieve and update, invoice lines and preview, billing portal and promotion codes, and its state cannot be extended by routes. So the Stripe twin is written here as one store, so a checkout, its subscription, invoice and payment stay consistent.

Start the API with the twin's prices and secret, and send its webhooks to the real route:

```bash
bun run twins -- --api-origin http://127.0.0.1:3010 --stripe-webhook-secret whsec_twinFixture
# STRIPE_WEBHOOK_SECRET=whsec_twinFixture
# STRIPE_PRICE_SUBSCRIPTION_PRO_MONTHLY=price_twinProMonthly   (see default-catalog.ts for the rest)
```

A checkout `url` opens the twin's page. Pay, decline or expire there; the real webhook handler then receives the events. `POST https://api.stripe.com/__twin/events/<id>/redeliver` sends an event again, to prove idempotency.

The Stripe SDK ignores `HTTPS_PROXY`. Until the app builds its client with a proxy-aware agent ([#12040](https://github.com/genfeedai/genfeed.ai/issues/12040) found this), specs pass `createProxyAgent(engine)` from `src/testing/proxy-agent.ts` as `httpAgent`.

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

Add it to `src/registry.ts`. The twin sees the provider host the app called in `x-forwarded-host`. Hosts that match a wildcard (`*.example.com`) lose to an exact host.

## Fixtures

Files in `fixtures/media` are served on `https://media.example.com/`. Fixtures are committed to a public repository and hold seeded data only. `bun run check:twin-fixtures` fails on a token, key, real email or production hostname, with the same rules as the e2e recordings, including `api_key=value` lines in text files. Binary media (images, audio, video) is not scanned: keep it to seeded content.

## Not on pull requests

The twin suite runs on the nightly run, the release gate and on demand, never on a pull request ([#12045](https://github.com/genfeedai/genfeed.ai/issues/12045)).
