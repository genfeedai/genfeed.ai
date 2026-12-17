# Genfeed Mobile (`@genfeedai/mobile`)

The Expo app opens Agent after sign-in. Library shows generated assets and Calendar groups upcoming and recent posts by day. Apps contains Create, Review, Analytics, links to web tools, appearance and sign-out. Web links open in the device browser.

Google sign-in uses the hosted login and a PKCE exchange. Better Auth session cookies are stored with Expo Secure Store. On a physical device the app requests notification permission and attempts to register the Expo push token.

## Development

Run `bun install` at the repository root. See [environment configuration](ENV.md) for API, Google sign-in and notification settings. The default API points to Genfeed Cloud. Set the API URL to your development server for local testing.

From `apps/mobile`, run `bun run start` for the Expo dev server, `bun run ios` for the iOS simulator or `bun run android` for Android. Use `bun run test` for Vitest and `bun run lint` for Expo lint.

Routes live in [app](app). The [API modules](services/api) load organization and brand scope and fetch Library, analytics and settings data.
