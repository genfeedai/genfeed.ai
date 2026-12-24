# Genfeed Mobile (`@genfeedai/mobile`)

Guests can draft prompts and use bundled presets. Signed-in users can generate images or five-second videos with credits and switch tabs while jobs run. The free guest trial is enabled for iPhone in app.config.js. The native DeviceCheck module requests a trial image from the public API. The preview and prompt stay in memory across login and are cleared at sign-out. No paid request is replayed. Returning accounts open Agent or resume their guest prompt in Create. New accounts can scan a public brand website, generate first drafts using credits, or skip setup. Apps contains Create, Review, Analytics, appearance and sign-out.

## iPhone image trial

The API requires its existing fal credentials and a JSON object with `teamId`, `keyId` and the DeviceCheck signing key in PEM format as `privateKey`. Hosted production reads the SecureString `/genfeed/devicecheck/production` using the API task role and the default SSM encryption key. Keep it outside the shared production parameter path. Self-hosted servers read a read-only file at `/run/secrets/genfeed-devicecheck.json`. Keep the key out of the app, source control and logs. DeviceCheck bit 0 is reserved for the one-free-image trial across the Apple developer team. The API preserves bit 1. This uses Apple's production DeviceCheck service for TestFlight. The simulator cannot redeem a trial.

The launch limits are five requests per IP per hour and 100 requests per day globally. A nonblocking Redis lock serializes the Apple check, single-image render and redemption across replicas because Apple tokens rotate. Busy or unconfigured servers decline the request. A failed render does not mark the device. A dropped connection after Apple accepts the update can consume the trial without delivering the preview.

Google sign-in uses the hosted login and a PKCE exchange. Better Auth session cookies are stored with Expo Secure Store. The app asks for notification permission after the first review or first drafts, then registers the Apple device token on a physical iPhone. The server sends through Apple only, so Android has no push yet. Account → Notifications turns it on later and sets the categories.

## Development

Run `bun install` at the repository root. See [environment configuration](ENV.md) for API, Google sign-in and notification settings. The default API points to Genfeed Cloud. Set the API URL to your development server for local testing.

From `apps/mobile`, run `bun run start` for the Expo dev server, `bun run ios` for the iOS simulator or `bun run android` for Android. Use `bun run test` for Vitest and `bun run lint` for Expo lint.

Routes live in [app](app). The [API modules](services/api) load organization and brand scope and fetch Library, analytics and settings data.

## Release iOS to TestFlight

Use **Actions → Mobile production - TestFlight → Run workflow** on `master`. Verify DeviceCheck in production before dispatch while the trial is enabled. The workflow checks API health, signed-in routes and (when enabled) the published guest image route before building and before submitting. These read-only checks cannot establish whether the Apple key works or the trial bit is available.

Before the first dispatch, restrict the GitHub `mobile-production` environment to the `master` branch. Set its `EXPO_TOKEN` secret and `EXPO_PROJECT_ID` variable for the linked Expo project. In EAS, configure iOS distribution signing and App Store Connect submission credentials for `ai.genfeed.mobile` (app ID `6848722952`). Configure the same public project ID in the EAS production environment. Initialize the remote iOS build number with `eas build:version:set --platform ios` to at least the highest uploaded or reserved build number before enabling builds.

Only the finished iOS store build from that run can be submitted. Re-running an old job skips release. Check App Store Connect for an existing upload before dispatching again. The general mobile build workflow never submits to TestFlight. App Store review and tester invitations are separate.
