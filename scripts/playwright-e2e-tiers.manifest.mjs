/**
 * Playwright full-tier quarantines.
 *
 * Canonical tier names (`core`, `authed`, `full`) live in `docs/e2e-tiers.md`
 * and `PLAYWRIGHT_E2E_TIER_CONTRACT`. Core and authed stay on their existing
 * shared selectors; this file also declares full-tier exclusions.
 *
 * Every quarantine must have a reason, an owner or tracking issue, and a
 * review date (`YYYY-MM-DD`). Expired rows fail CI so they cannot rot.
 */

/**
 * @typedef {{
 *   file: string,
 *   reason: string,
 *   owner?: string,
 *   trackingIssue?: number,
 *   reviewBy: string,
 * }} PlaywrightE2eQuarantine
 */

/** @type {PlaywrightE2eQuarantine[]} */
export const PLAYWRIGHT_E2E_QUARANTINES = [];

/** Specs owned by other execution lanes, not broken-test quarantines. */
export const PLAYWRIGHT_E2E_LANE_EXCLUSIONS = [
  {
    lane: 'desktop-runtime',
    file: 'playwright/e2e/tests/desktop/desktop-browser-electron.spec.ts',
    reason:
      'Requires the built Electron app and isolated loopback shell. Desktop QA executes playwright-desktop-runtime-electron.config.ts weekly, manually, and before desktop releases.',
  },
  {
    lane: 'desktop-runtime',
    file: 'playwright/e2e/tests/desktop/desktop-runtime-electron.spec.ts',
    reason:
      'Requires the built Electron app and isolated loopback shell. Desktop QA executes playwright-desktop-runtime-electron.config.ts weekly, manually, and before desktop releases.',
  },
  {
    lane: 'authed',
    file: 'playwright/e2e/tests/smoke/all-app-pages.authed.spec.ts',
    reason:
      'Requires a real Better Auth session. Executed by the hermetic authed job (`test:e2e:authed` / e2e-frontend-authed), not the mocked app-core full tier.',
  },
  {
    lane: 'authed',
    file: 'playwright/e2e/tests/smoke/studio-motion.authed.spec.ts',
    reason:
      'Requires a real Better Auth session. Executed by the hermetic authed job (`test:e2e:authed` / e2e-frontend-authed), not the mocked app-core full tier.',
  },
  {
    lane: 'authed',
    file: 'playwright/e2e/tests/smoke/unknown-route-hydration.authed.spec.ts',
    reason:
      'Requires a real Better Auth session. Executed by the hermetic authed job (`test:e2e:authed` / e2e-frontend-authed), not the mocked app-core full tier.',
  },
  {
    lane: 'cross-app',
    file: 'playwright/e2e/tests/website/home.spec.ts',
    reason:
      'Targets the marketing website app, not mocked Studio app-core. Covered by playwright-cross-app.config.ts.',
  },
  {
    lane: 'cross-app',
    file: 'playwright/e2e/tests/website/navigation.spec.ts',
    reason:
      'Targets the marketing website app, not mocked Studio app-core. Covered by playwright-cross-app.config.ts.',
  },
  {
    lane: 'cross-app',
    file: 'playwright/e2e/tests/website/pricing.spec.ts',
    reason:
      'Targets the marketing website app, not mocked Studio app-core. Covered by playwright-cross-app.config.ts.',
  },
  {
    lane: 'cross-app',
    file: 'playwright/e2e/tests/website/seo.spec.ts',
    reason:
      'Targets the marketing website app, not mocked Studio app-core. Covered by playwright-cross-app.config.ts.',
  },
  {
    lane: 'cross-app',
    file: 'playwright/e2e/tests/website/products.spec.ts',
    reason:
      'Targets the marketing website app, not mocked Studio app-core. Covered by playwright-cross-app.config.ts.',
  },
  {
    lane: 'cross-app',
    file: 'playwright/e2e/tests/website/use-cases.spec.ts',
    reason:
      'Targets the marketing website app, not mocked Studio app-core. Covered by playwright-cross-app.config.ts.',
  },
  {
    lane: 'cross-app',
    file: 'playwright/e2e/tests/website/vs-pages.spec.ts',
    reason:
      'Targets the marketing website app, not mocked Studio app-core. Covered by playwright-cross-app.config.ts.',
  },
  {
    lane: 'cloud',
    file: 'playwright/e2e/tests/cloud/billing-credits.spec.ts',
    reason:
      'Needs the Cloud build (test-only `NEXT_PUBLIC_GENFEED_E2E_DEPLOYMENT=cloud`); the Community-built full tier gates credit reads behind hasOrganizationBillingHint(). Executed by the e2e-cloud-billing job in playwright-full-nightly.yml.',
  },
  {
    lane: 'cloud',
    file: 'playwright/e2e/tests/cloud/credits-recovery.spec.ts',
    reason:
      'Needs the Cloud build (test-only `NEXT_PUBLIC_GENFEED_E2E_DEPLOYMENT=cloud`); the Community-built full tier gates credit reads behind hasOrganizationBillingHint(). Executed by the e2e-cloud-billing job in playwright-full-nightly.yml.',
  },
  {
    lane: 'cloud',
    file: 'playwright/e2e/tests/cloud/consent-card.spec.ts',
    reason:
      'Only a Cloud build shows the privacy choice card. Needs the Cloud build (test-only `NEXT_PUBLIC_GENFEED_E2E_DEPLOYMENT=cloud`). Executed by the e2e-cloud-billing job in playwright-full-nightly.yml.',
  },
  {
    lane: 'cloud',
    file: 'playwright/e2e/tests/cloud/google-sign-in.spec.ts',
    reason:
      'Google sign-in is hidden on a Community build without a key; Cloud always shows it. Needs the Cloud build (test-only `NEXT_PUBLIC_GENFEED_E2E_DEPLOYMENT=cloud`). Executed by the e2e-cloud-billing job in playwright-full-nightly.yml.',
  },
  {
    lane: 'cloud',
    file: 'playwright/e2e/tests/cloud/onboarding-paid-trial.spec.ts',
    reason:
      'Paid onboarding needs the Cloud deployment and synthetic checkout pricing. All eight scenarios execute in the required e2e-cloud-billing job in playwright-full-nightly.yml.',
  },
  {
    lane: 'twins',
    file: 'playwright/e2e/tests/twins/stripe-checkout.spec.ts',
    reason:
      'Buys a plan through the Stripe twin against the real API, database and webhook handler. Executed by e2e-twins.yml (`test:e2e:twins`), not the mocked app-core full tier.',
  },
  {
    lane: 'twins',
    file: 'playwright/e2e/tests/twins/agent-turn.spec.ts',
    reason:
      'Runs agent turns through the real API against the LLM twin. Executed by e2e-twins.yml (`test:e2e:twins`), not the mocked app-core full tier.',
  },
  {
    lane: 'twins',
    file: 'playwright/e2e/tests/twins/agent-page.spec.ts',
    reason:
      'Asks the agent page a question against the real stack and the LLM twin. Executed by e2e-twins.yml (`test:e2e:twins`), not the mocked app-core full tier.',
  },
  {
    lane: 'twins',
    file: 'playwright/e2e/tests/twins/sign-up.spec.ts',
    reason:
      'Needs the real stack behind the provider twins and a launcher that sets the proxy and CA. Executed by e2e-twins.yml (`test:e2e:twins`), not the mocked app-core full tier.',
  },
  {
    lane: 'release-install',
    file: 'playwright/e2e/tests/release/app-loads.spec.ts',
    reason:
      'LOCAL seeded image contract (`/default/default/workspace`). Not mocked app-core.',
  },
  {
    lane: 'release-install',
    file: 'playwright/e2e/tests/release/workspace-loads.spec.ts',
    reason:
      'Requires a live LOCAL brand switcher and seeded workspace, not mocked app-core.',
  },
  {
    lane: 'release-install',
    file: 'playwright/e2e/tests/release/api-integration.spec.ts',
    reason:
      'Hits live `GET /v1/auth/bootstrap` against a seeded API, not mocked app-core.',
  },
  {
    lane: 'release-install',
    file: 'playwright/e2e/tests/release/health.spec.ts',
    reason:
      'Hits the live API health endpoint, not the mocked app-core full tier.',
  },
  {
    lane: 'release-install',
    file: 'playwright/e2e/tests/release/first-signup.spec.ts',
    reason:
      'Signs up through the UI of a released image with a real Better Auth API, not mocked app-core.',
  },
];

/** Single selector set for local core and CI shards. */
export const PLAYWRIGHT_E2E_CORE_PATHS = [
  'playwright/e2e/tests/smoke',
  'playwright/e2e/tests/core',
  'playwright/e2e/tests/onboarding/onboarding.spec.ts',
  'playwright/e2e/tests/shell/agent-dock.spec.ts',
  'playwright/e2e/tests/shell/context-sidebar.spec.ts',
  'playwright/e2e/tests/shell/page-context-contract.spec.ts',
  'playwright/e2e/tests/studio/clipper.spec.ts',
  'playwright/e2e/tests/studio/playground-video-actions-drafts.spec.ts',
];
