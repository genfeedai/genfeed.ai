# Genfeed Mobile (`@genfeedai/mobile`)

The Expo app opens the Library after sign-in. Browse images and videos, inspect asset details, view analytics and change appearance in Settings. Better Auth session cookies are stored with Expo Secure Store. On a physical device the app requests notification permission and attempts to register the Expo push token.

[Review and publishing](https://github.com/genfeedai/genfeed.ai/issues/6311) are planned. Use the web app to approve or schedule posts. The mobile app has no approval queue or offline publishing flow.

## Development

Run `bun install` at the repository root. See [environment configuration](ENV.md) for API, Google sign-in and notification settings. The default API points to Genfeed Cloud. Set the API URL to your development server for local testing.

From `apps/mobile`, run `bun run start` for the Expo dev server, `bun run ios` for the iOS simulator or `bun run android` for Android. Use `bun run test` for Vitest and `bun run lint` for Expo lint.

Routes live in [app](app). The [API modules](services/api) load organization and brand scope and fetch Library, analytics and settings data.
