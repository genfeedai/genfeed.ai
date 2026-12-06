# Desktop Release QA

Use this checklist for desktop release candidates and PRs that can affect the
packaged Electron shell.

## Automated Gate

- GitHub Actions workflow: `Desktop QA`.
- Trigger: desktop release tags, manual dispatch, and trunk PR/release gates that
  call the reusable `Desktop QA` workflow.
- Command: `bunx turbo run qa:release --filter=@genfeedai/desktop`.
- Coverage: desktop lint, type-check, Bun tests, native rebuild, canonical
  `apps/web` standalone build, and Electron `--smoke-test` readiness. Smoke only
  passes after `did-finish-load`, the `gf-desktop-shell` body marker renders,
  and the sandboxed preload exposes the desktop bridge.

## Manual Checklist

- Fresh launch shows the Electron-owned boot screen before the app shell loads.
- The loaded product surface is the canonical `apps/web`; no desktop-local
  renderer or credential form is packaged.
- Browser sign-in uses system-browser PKCE and rejects invalid or replayed
  callbacks.
- Successful exchange installs the exact signed Better Auth cookie on the
  loopback shell origin as a host-only, HttpOnly cookie with its expiration.
- Browser requests use same-origin `/v1`; the `gf_` API key is absent from page
  state and only appears in main-process request-header injection.
- Restart restores a non-expired persisted cookie; an expired cookie/key pair
  recovers to the login surface.
- Sign-out removes the cookie and API key together before emitting signed-out
  state.
- Genfeed Cloud generation is available after sign-in when the API is reachable.
- Cloud smoke confirms the canonical shell renders.
- Workspace agent boundary (release blocker while the project folder is
  offered): on the packaged macOS build, with Claude Code signed in, run
  `GENFEED_WORKSPACE_AGENT_INTEGRATION=1 bun test --tsconfig-override ./tsconfig.json src/main/workspace-agent.integration.test.ts`
  from `apps/desktop`. It must pass: a write inside the folder works, writes to
  a sibling folder and to the parent fail, and a canary file in the home
  directory is not read. Then pick a folder in the agent panel, confirm the
  native dialog, ask for a caption and export, and check the run card lists the
  steps and that "Show in folder" opens the file. Record the Claude Code and
  macOS versions with the result. Until it passes for the release candidate, do
  not release a build that shows the project folder (ADR
  `ADR-DESKTOP-SURFACES-AND-AGENT-FILE-ACCESS`).
- Tools button (agent panel, Claude Code runtime): shows a warning state when a
  tool is missing and lists the one install command for it.
- Weekly Reel run (the bar for the Desktop agent, #12298): on the packaged
  build with a local runtime, signed in to a workspace with a connected channel
  and at least one published video, ask "make this week's Reel from what
  worked" and follow it from the first message to a scheduled post. Check in
  order: the What worked card lists the brand's own videos with views, then
  "Use as reference" carries one into the brief; the brief card keeps the
  reference video's scene count and timing; three versions appear on the
  versions card; picking one continues the work; captions and the export are
  made in the project folder and the run card lists the steps; a draft and its
  approval card follow, and nothing is scheduled before the person approves.
  Record the screen, run the same request through the Genfeed MCP connector in
  a general chat assistant's own app, and note for each step whether Desktop is
  behind, level or ahead. File an issue for every step where it is behind and
  link them from the evidence.
- Packaged artifacts include `Genfeed-*.dmg`, `Genfeed-*.zip`, and
  `genfeed-desktop-release.json`.

## Release Evidence

- Link the passing `Desktop QA` workflow run for the candidate branch or PR.
- Link the `Desktop Release` workflow run for the signed macOS artifact.
- Attach or reference the generated `genfeed-desktop-release.json` manifest.
- When authenticated screenshot evidence is required, provide the optional
  `GENFEED_DESKTOP_VISUAL_QA_SESSION` release-only fixture to the trusted job.
  It contains a disposable `gf_` key plus signed cookie, is consumed only by
  Electron main, and must never be uploaded as evidence or used as a customer
  or production runtime credential. When it is absent, the workflow records the
  deferral while keeping Desktop QA, smoke, signing, notarization, and
  Gatekeeper verification as hard release gates.
- When captured, attach the `genfeed-desktop-visual-qa` artifact containing
  `desktop-login.png`, `pkce-callback.png`, `authenticated-route.png`,
  `logout.png`, `restart-persistence.png`, and
  `expired-credential-recovery.png`, captured from the packaged `.app`.
- Record macOS runner version, release tag or commit SHA, signing/notarization
  result, and any deferred manual checklist item.
