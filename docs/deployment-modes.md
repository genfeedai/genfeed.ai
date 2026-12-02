# Deployment Modes

Genfeed runs in **three modes** from one codebase. This is the contributor-facing
summary; the canonical, decision-of-record version is the ADR at
[`.agents/memory/architecture/ADR-DEPLOYMENT-MODES.md`](../.agents/memory/architecture/ADR-DEPLOYMENT-MODES.md).

## The three modes

|                       | **SaaS**                                                                     | **Community**                                                   | **Desktop**                                                                        |
| --------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| **For**               | Customers using the hosted product                                           | Self-hosters running the whole stack                            | Creators who want the app plus their own machine's tools (terminal, CLIs, local edits) |
| **Get it**            | app.genfeed.ai                                                               | Download the checksummed GitHub release bundle                  | Build from source; tagged macOS artifacts appear in GitHub Releases when published |
| **Orgs**              | many (isolated tenants)                                                      | **one**                                                         | those of the server it signs in to                                                 |
| **Brands**            | many per org                                                                 | **many**                                                        | many                                                                               |
| **Auth**              | Better Auth (email/password, magic link, Google)                             | Better Auth, self-hostable — local sign-up by default, optional no-login mode | Better Auth on the server it picked (Genfeed Cloud or a self-hosted API)           |
| **Storage**           | S3                                                                           | local filesystem                                                | the server's (the Library). Working folders stay on disk; only final products upload |
| **Generation**        | managed                                                                      | your own provider keys (BYOK), free                             | through the server's API, on credits; no local models                              |
| **Managed inference** | credit-backed managed providers; included credits depend on the current plan | buy cloud credits, use via API                                  | buy cloud credits, use via API                                                     |

## Choosing a mode (env)

- **SaaS** — a production build whose URL env keys (`GENFEEDAI_APP_URL`, `GENFEEDAI_API_PUBLIC_URL`, …) or browser hostname are on `*.genfeed.ai` (+ Better Auth, AWS, Stripe). With `NODE_ENV=production` the domain is the only signal (on the web app's server paths — runtime config, auth bootstrap, admin gate — it is the request `Host`, so no URL env is needed there); `GENFEED_CLOUD` / `NEXT_PUBLIC_GENFEED_CLOUD` are ignored, so a self-hoster cannot flip into Cloud. They still select Cloud outside production (Portless, local Cloud). Playwright production builds on localhost use the test-only `NEXT_PUBLIC_GENFEED_E2E_DEPLOYMENT=cloud|self-hosted`, which is ignored on any `*.genfeed.ai` host.
- **Community** — leave `GENFEED_CLOUD` unset. The release bundle's default
  `.env.example` enables local Better Auth sign-up
  (`BETTER_AUTH_ENABLED=true`, `NEXT_PUBLIC_BETTER_AUTH_ENABLED=true`) so the
  first user can create an account. Set both to `false` in the installation
  `.env` for a single-user workspace with no login wall; the API then accepts
  tokenless local identity only from loopback and the Docker network.
  A repository source checkout uses `docker/.env` instead.
  Community is still one org and does not require a Better Auth cloud account.
- **Desktop** — the Electron shell sets `NEXT_PUBLIC_DESKTOP_SHELL=1`. The
  current release workflow packages macOS only; this repository does not claim
  Windows or Linux installers. Desktop is a client of Genfeed Cloud or a
  self-hosted server, picked in the in-app server switcher, and has no local
  mode, database or generation. It adds what a machine gives: a terminal, the
  user's own Claude Code and Codex, and project folders for editing with local
  tools. Which surfaces are web, Desktop or both, and what an agent may do in a
  folder, is decided in
  [`ADR-DESKTOP-SURFACES-AND-AGENT-FILE-ACCESS`](../.agents/memory/architecture/ADR-DESKTOP-SURFACES-AND-AGENT-FILE-ACCESS.md).

Code must read these axes through `@genfeedai/config/deployment`; direct mode
checks against the environment are rejected by the architecture guard. Boolean
mode flags accept trimmed, case-insensitive `1` or `true` values.

## Billing: one build, a runtime gate

SaaS and community images ship the **same** billing code. Organization
subscription billing lives in the API under
`apps/server/api/src/collections/{subscriptions,user-subscriptions,subscription-attributions}/`
and is AGPL like the rest of the repository — there is no commercial subtree
and no build flavor.

Which implementation is live is decided **at boot**, in
`apps/server/api/src/common/subscriptions/billing.providers.ts`, by
`hasOrganizationBilling()` (SaaS via a public `*.genfeed.ai`
URL — `GENFEED_CLOUD` outside production only — or a licensed self-host via `GENFEED_LICENSE_KEY`):

- **Organization billing live** — the shared billing tokens
  (`SUBSCRIPTIONS_SERVICE`, `USER_SUBSCRIPTIONS_SERVICE`,
  `SUBSCRIPTION_ATTRIBUTIONS_SERVICE`) bind the Stripe-backed services and the
  billing controllers are registered.
- **Community self-host** — the tokens bind the colocated community stubs
  (`apps/server/api/src/common/subscriptions/oss-*.service.ts`) and no billing
  routes are registered. Always-on webhook/read paths return domain-safe values;
  user-initiated org billing throws an explicit 403 pointing here. Hosted
  credits go through the managed checkout
  (`/v1/services/stripe/managed/checkout`) instead.

`initializeLicenseVerification()` runs in `main.ts` before the app module is
imported, so reading the gate from `@Module()` metadata is safe — the same
pattern `CreditsModule` uses for `usesMeteredCredits()`. The gate is covered
by `billing.providers.spec.ts`, which asserts the SaaS, community, and
licensed-self-host bindings.

## Key rules

- **Brand is the content context.** You always pick a brand to create content, so
  the **brand switcher is shown in every mode**. The **org switcher only appears
  in SaaS**, where there are multiple tenants to switch between.
- **Single-tenant by default.** Community is one org, and Desktop uses the orgs of
  the server it signs in to. Multi-tenant
  isolation (many orgs in one deployment) is a SaaS/Enterprise feature.
- **BYOK is always free.** Bring your own provider keys and generate at no cost to
  Genfeed.
- **Managed inference is cloud-only.** To have Genfeed run the models for you, buy
  credits on the cloud and use the issued API key against the cloud
  `/v1/managed-inference` endpoint. A self-hosted instance does not sell credits
  locally.
- **SaaS admin access is a platform role.** `/admin` is gated by
  `users.platformRole = 'SUPERADMIN'`, separate from organization owner/admin
  roles. On Genfeed Cloud the role is set by Genfeed. On a self-hosted install
  the first account created becomes the superadmin; later accounts are users.
  See [MCP operator layer](./mcp-operator-layer.md).
- **Product modules and features are Admin flags.** Every deployment switches
  them at `/admin/platform/flags` (stored on the platform-settings row); all default on.
  Nested flags (Studio surfaces such as Motion or Clips, Library canvas,
  Replies) are only in effect while their parent is on. A module or surface
  that is off disappears from the nav, its routes answer 404 and its API
  answers 404; superadmins keep access. There is no env or PostHog flag for product behaviour.

## See also

- [Self-hosting guide](self-hosting.md)
- [Architecture overview](architecture.md)
- [OSS ↔ Cloud execution boundaries](execution-boundaries.md)
