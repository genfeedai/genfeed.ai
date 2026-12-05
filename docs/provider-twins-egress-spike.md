# Provider twins egress spike

[Issue #12040](https://github.com/genfeedai/genfeed.ai/issues/12040) · [Provider twins epic](https://github.com/genfeedai/genfeed.ai/issues/12039)

**Decision.** Use Mockttp as the test-only HTTPS ingress for the twin engine and route supported hosts to `emulate` instances. The environment proxy alone leaves gaps. Stripe, grammY, and the two AWS SDK clients need an explicit proxy-aware agent. Bluesky OAuth uses a dedicated SSRF-protected transport and needs a separate routing decision.

Two approaches were evaluated. Endpoint overrides work for SDKs that expose them, but Genfeed also uses hardcoded hosts throughout its HTTP integrations. The Node environment proxy retains those URLs, intercepts them in a separate process, and lets the engine enforce a single host allowlist. That gives the widest coverage with the fewest app changes. Keep any necessary SDK transport options at the client construction boundaries. A full app run must also block external egress at the test environment boundary so an unsupported client cannot call a live provider.

## Cloud transport results

These are real SDK calls on the repository's pinned Node `26.12.1`, using the direct dependency versions at `c84d794b2e`. Mockttp 4.7.0 terminated TLS with a generated CA. Each row ran in a fresh subprocess with the proxy and CA, with the proxy alone, and without either. Child DNS blocked direct provider connections. The journal's method and URL prove routing. For successful rows, removing the CA stopped the request before it reached the HTTP journal. SDK return shapes, app boot, OAuth redirects, WebSockets, and end-to-end flows were outside this check.

| Client | Server usage | Env proxy | Extra CA | Proxy journal with CA |
| --- | --- | --- | --- | --- |
| Node HTTPS | Control | Yes | Yes | `GET probe.invalid/https` |
| Node fetch | API, workers, files, MCP and shared adapters | Yes | Yes | `GET openrouter.ai/api/v1/models` |
| axios | API, files, notifications, Slack, Telegram, MCP | Yes | Yes | `GET graph.facebook.com/v25.0/me` |
| Nest HttpService | API, workers, files, Discord, Slack, Telegram, MCP | Yes | Yes | `GET graph.facebook.com/v25.0/me` |
| Stripe | API | No | Yes with explicit agent | `GET api.stripe.com/v1/prices/price_fixture` with `httpAgent` |
| Replicate | API, workers | Yes | Yes | `GET api.replicate.com/v1/predictions/fixture` |
| fal client | API, workers | Yes | Yes | `GET queue.fal.run/fal-ai/flux/requests/fixture/status?logs=0` |
| OpenAI | API, workers | Yes | Yes | `GET api.openai.com/v1/models` |
| Anthropic | API | Yes | Yes | `GET api.anthropic.com/v1/models` |
| ElevenLabs | API, workers | Yes | Yes | `GET api.elevenlabs.io/v2/voices` |
| X / twitter-api-v2 | API | Yes | Yes | `GET api.x.com/2/users/me` |
| YouTube SDK | API, files | Yes | Yes | `GET youtube.googleapis.com/youtube/v3/channels?id=fixture&part=id` |
| Google OAuth2Client | API, files | Yes | Yes | `POST oauth2.googleapis.com/token` |
| LinkedIn AuthClient | API | Yes | Yes | `POST www.linkedin.com/oauth/v2/accessToken` |
| Bluesky safeFetchWrap | API | No | Unverified | No entry. Its dedicated dispatcher ignores the environment proxy. Keep SSRF checks enabled and use a separately verified test network or a test-only transport. |
| grammY | API, notifications, Telegram | No | Yes with explicit agent | `POST api.telegram.org/botfixture/getMe` with `client.baseFetchConfig.agent` |
| Discord REST | Discord, notifications | Yes | Yes | `GET discord.com/api/v10/users/@me` |
| Slack WebClient | Notifications | Yes | Yes | `POST slack.com/api/auth.test` |
| Slack Bolt WebClient | Slack | Yes | Yes | `POST slack.com/api/auth.test` |
| Resend | Notifications | Yes | Yes | `POST api.resend.com/emails` |
| PostHog SDK via @posthog/mcp | MCP | Yes | Yes | `POST eu.i.posthog.com/i/v1/analytics/events` |
| Sentry Node transport | API, workers, files, notifications, Discord, Slack, Telegram, MCP | With lowercase `https_proxy` | Yes with lowercase `https_proxy` | `POST sentry.example.test/api/1/envelope/` with lowercase `https_proxy` |
| AWS S3 | Files, shared storage | No | Yes with explicit agent | `HEAD twins-fixture.s3.us-west-1.amazonaws.com/fixture.png` with `requestHandler.httpsAgent` |
| AWS CloudWatch | Workers | No | Yes with explicit agent | `POST monitoring.us-west-1.amazonaws.com/` with `requestHandler.httpsAgent` |

For each explicit agent result, the spike used Node's proxy-enabled `https.globalAgent`. For AWS, multipart uploads use the S3 client's transport. Presigning produces a URL without making an HTTP request, so the consumer of the URL needs its own routing check. Stripe also exposes an endpoint override through `host`, `port`, and `protocol`, grammY through `client.apiRoot`, and AWS through `endpoint`. Those overrides were not needed for the four successful agent checks.

The matrix covers provider HTTP transports. Optional operational surfaces such as the Better Auth dashboard, external MCP servers, and transport inside media binaries need separate verification if the twin profile enables them. Redis and Postgres use their native protocols.

## Built-in emulator checks

A separate local smoke check used [`emulate@0.15.0`](https://www.npmjs.com/package/emulate/v/0.15.0). Through Mockttp host routes, the OpenAI SDK listed models from the AI emulator and the Resend SDK created a message with an ID. An unlisted host returned 599 and appeared in the Mockttp journal.

| Surface | Observed behavior and gaps |
| --- | --- |
| OpenAI, Anthropic, OpenRouter | `/v1/models`, Chat Completions, Responses and Anthropic Messages returned 200. OpenRouter's `/api/v1/models` also returned 200. Embeddings and OpenRouter's generation lookup returned 404. Scripted streaming, tool calls and cancellation still need app-level coverage. |
| ElevenLabs and media | ElevenLabs speech with timestamps and OpenAI image generation returned 200. ElevenLabs voice search returned 404. This release also advertises xAI and Veo video. Replicate and fal still need custom twins. |
| Stripe | Checkout session and charge listing returned 200. Subscription retrieve and update, invoice lines and preview, billing portal, and promotion code listing returned route-level 404s. The billing lifecycle in #12043 needs those gaps filled. |
| S3 | Bucket create and path-style object PUT and GET returned 200. Genfeed's virtual-host requests, presigned URL consumption and SDK round trips still need coverage. |
| Resend and Slack | Resend email creation and Slack `auth.test` returned 200. Slack `apps.connections.open` returned 404. |
| Twilio | The messaging endpoint accepted local credentials and returned a 400 for the `whatsapp:` sender. Verify seeded WhatsApp sender support and the template payload before adopting it for that flow. |
| Google | `/oauth2/token` recognized a token exchange and rejected the fixture code with `invalid_grant`. Genfeed's Google OAuth client sends `/token` to `oauth2.googleapis.com`, so the route needs a mapping. The YouTube data endpoint returned 404. |

[Engine issue #12041](https://github.com/genfeedai/genfeed.ai/issues/12041) can use `emulate` for service behavior and Mockttp for ingress. Its shared journal and reset need to cover both built-in and custom services. Check unknown paths as well as unknown hosts when mapping the engine's strict 599 behavior. Preserve known resource-level 404s from service routes.
