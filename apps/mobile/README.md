# Genfeed Mobile (`@genfeedai/mobile`)

Guests see one prompt with a few image suggestions and no tabs. Preset covers ship with the app. Signed-in users can generate images or five-second videos with credits and switch tabs while jobs run. The free guest trial is enabled for iPhone in app.config.js. The native DeviceCheck module requests a trial image from the public API. The preview and prompt stay in memory across login and are cleared at sign-out. No paid request is replayed. Returning accounts open Agent with their guest prompt filled in. New accounts can scan a public brand website, generate first drafts using credits, or skip setup. The tabs are Agent, Calendar, Create and More. More holds the Library, notifications, appearance, legal pages, sign-out and account deletion.

## iPhone image trial

The API requires its existing fal credentials and a JSON object with `teamId`, `keyId` and the DeviceCheck signing key in PEM format as `privateKey`. Hosted production reads the SecureString `/genfeed/devicecheck/production` using the API task role and the default SSM encryption key. Keep it outside the shared production parameter path. Self-hosted servers read a read-only file at `/run/secrets/genfeed-devicecheck.json`. Keep the key out of the app, source control and logs. DeviceCheck bit 0 is reserved for the one-free-image trial across the Apple developer team. The API preserves bit 1. This uses Apple's production DeviceCheck service for TestFlight. The simulator cannot redeem a trial.

The launch limits are five requests per IP per hour and 100 requests per day globally. A nonblocking Redis lock serializes the Apple check, single-image render and redemption across replicas because Apple tokens rotate. Busy or unconfigured servers decline the request. A failed render does not mark the device. A dropped connection after Apple accepts the update can consume the trial without delivering the preview.

Sign in with Apple sends Apple's identity token to `/v1/auth/sign-in/social`. Only the hosted API accepts it, and the App ID needs the Sign in with Apple capability. Google sign-in uses the hosted login and a PKCE exchange. Better Auth session cookies are stored with Expo Secure Store. The app asks for notification permission after the first review or first drafts, then registers the Apple device token on a physical iPhone. The server sends through Apple only, so Android has no push yet. More → Notifications turns it on later and sets the categories.

## AI consent and account deletion

Each screen that sends a prompt, a website or brand details to an AI provider asks first, and asks again the next time that screen loads.

More → Delete account records the request on the user. Nothing is deleted automatically. The `user.deletion_requested` system event alerts the operator, and Admin → Users filters on Deletion requested. An owner of a workspace with other active members must give another member the owner role first.

## Development

Run `bun install` at the repository root. See [environment configuration](ENV.md) for API, Google sign-in and notification settings. The default API points to Genfeed Cloud. Set the API URL to your development server for local testing.

From `apps/mobile`, run `bun run start` for the Expo dev server, `bun run ios` to build the app and open it in the iOS simulator, or `bun run android` for Android. The app has its own native modules, so it does not run in Expo Go. Use `bun run test` for Vitest and `bun run lint` for Expo lint.

Routes live in [app](app). The [API modules](services/api) load organization and brand scope and fetch Library, analytics and settings data.

## Release iOS to TestFlight

Run **Actions → Mobile - iOS TestFlight → Run workflow** on `master`. It checks the production API, runs the mobile tests, builds the app and its widget on a GitHub Mac, and signs them with the App Store Connect key the desktop release uses. No Expo account is involved.

- **`publish` off:** builds and signs without uploading. Use it to check signing.
- **`publish` on:** also uploads. Xcode takes the next free build number from App Store Connect.

Every build is marked for internal testing, so Apple refuses it for external testers and the App Store. Re-running an old job does nothing; start a new run instead. While the guest trial is enabled, verify DeviceCheck in production first: the API check cannot tell whether the Apple key works or the trial bit is available. One exception: an unverified build may go to the owner as the only internal tester, to run that check on a real iPhone. The trial must be verified before any other tester or the App Store.

## Push notifications

The server sends through Apple. It needs the `APNS_CREDENTIALS` secret on the notifications service: JSON with `teamId`, `keyId` and the push key's PEM text as `privateKey`. Create the key for both the sandbox and production. Without it, push is off and the rest works.

Android needs a Firebase project, its `google-services.json` in the app, a notification channel, and a sender for Firebase Cloud Messaging on the server.
