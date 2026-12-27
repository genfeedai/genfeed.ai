# Agent-first shell operations

The agent-first shell is the permanent protected application UI. It is not a
feature flag, cohort, deployment-mode experiment, or user preference.

Every registered protected route renders as either a conversation or a focused
canvas inside the same shell. SaaS onboarding also starts in the org-scoped
agent onboarding flow. Community and Desktop retain their local form onboarding
only where the managed orchestrator is unavailable; after onboarding, their
protected application routes use the same agent-first shell.

## Navigation

One sidebar (`app-sidebar/AppSidebarFrame`) carries the whole app, on desktop
and in the phone drawer. There is no app rail and no app switcher.

- The pages the person keeps come first, then More.
- More lists the pages that are not kept, and a pin moves one into the sidebar.
  A kept page unpins from its own row. Customize sidebar, at the end of More,
  replaces the pages in the sidebar with a list of all of them: a checkbox
  keeps a page and its handle moves it by drag, touch or the arrow keys. The
  Apps page pins into the same list. The choice and the order are per device.
  Library, Calendar and Analytics are kept by default; Messages is not.
- Opening a page never adds, removes or moves a row. While a page that is not
  kept is open, More is highlighted. Unpinning the open page does not leave it.
- Until the organization's settings are read, a kept page that depends on them
  holds its place with a placeholder that opens nothing, so the rows under it
  do not move. A page the organization does not have, or a failed read, closes
  the gap.
- The threads fill the rest. Their header holds Search, Filters and New thread,
  and the assistant is the first row. Snoozed and Resolved stay at the foot of the
  list, above the account, while the other threads scroll.
- A thread row leads with what the thread made last, its brand's logo when it
  made words only, or the initials of its title, and names its status under the
  title. Filters → Row size changes Large to Compact on this device. Compact
  fits the picture, title and priority status or date on one line. Clearing
  filters keeps the size. Select in a row menu starts a selection on touch.
  The toolbar checkbox selects all loaded matches in the main list. Each
  folded group has its own checkbox. Shift-click selects a range.
- A page with its own menu replaces the whole main menu: Back on top, then the
  section's name, its action and its items. The account row stays. Back returns
  to the main menu.
- Opening a thread scrolls its row into view once, unless it is already visible
  or the person is using the list.
- Threads needing input come first, then work in progress, work ready for
  review and the rest. Within each priority, the date shown is the update time
  used for paging, newest first. Opening a thread keeps that time. Load more
  reads the next page. Search reads every page before it says nothing matches.
- In the phone drawer, whatever opens behind the drawer closes it: links, and
  buttons through `useSidebarClose`.
- Search lists the sidebar's pages as "Go to …" at every width, whether the
  phone drawer is open or closed.
- The account, by name, sits at the foot, with Settings beside it. Its menu holds
  the Mac app, and Admin for superadmins.
- Back, the pages and More are the same row. One row is highlighted at a time: in
  the Library an open folder, otherwise its page.
- Notifications and Chat keep their places in the top bar while the side panel
  loads. The bell cannot be used until the panel is ready.

## Page height

The shell fills the space the top bar, banner and page header leave, at every
width. A page scrolls inside it and the document does not, so on a phone the
page header stays in view. Routes outside the shell, such as admin, still scroll
with the document on phones.

## Runtime contract

- There is no `conversation_shell` configuration key.
- There is no feature-flag evaluation endpoint or client polling.
- Admin module flags hide modules, never the shell itself.
- There is no session-persistent circuit breaker to a legacy UI.
- Registered routes cannot opt out through a `dedicated` route mode.
- The legacy terminal dock is not registered or mounted.
- A shell render exception stays inside the shell ErrorBoundary and is reported
  to the existing logger/Sentry path.

Canonical protected URLs, authorization, scope validation, browser history,
typed references, version pins, approval integrity, and restoration rules remain
unchanged.

## Recovery

Production recovery is a deploy operation:

1. Confirm the failing production SHA and affected route class.
2. Revert the responsible change on the default branch.
3. Let the normal production workflow deploy the reverted SHA.
4. Verify authenticated shell bootstrap, a direct product route, a conversation
   route, and SaaS agent onboarding.

Do not add a runtime kill switch or restore the legacy shell as a fallback.
Localized failures should use the shell ErrorBoundary, typed empty/error states,
and retry behavior.

## Health evidence

The permanent shell keeps content-free telemetry for sessions, transitions,
render/restoration errors, scope corrections, overlay abandonment,
version-bound approvals, and first useful paint. These events are health and
safety evidence, not rollout gates.

PostHog remains SaaS-only and applies the existing recursive deny-list scrub.
Self-hosted and Desktop do not add product-analytics call-home; their safety
counters remain in local operator logs. Never attach prompts, messages,
generated content, credentials, tokens, exception text, or direct identifiers
to shell analytics.
