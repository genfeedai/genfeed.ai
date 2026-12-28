# ADR: Desktop Local Control Plane And Dedicated Content Agents

## Status

Accepted · 2026-12-08

## Context

Genfeed Desktop (`apps/desktop`) runs local agent CLIs (Claude Code, Codex, Antigravity, OpenCode) on the user's own subscriptions while keeping generation, Brand Kits, workflows, billing, Library, and publishing on the selected Genfeed server (Genfeed Cloud or self-hosted).

Today, local agent orchestration lives directly inside Electron's `ipcMain` process (`apps/desktop/src/main.ts` and `cli-agent-runtime.service.ts`), which creates five structural limits:

1. **No standalone localhost control plane.** Local turns are tied to Electron IPC rather than a loopback HTTP/WebSocket daemon, so headless localhost usage (`gf studio`), crash survival across UI reloads, and future remote/mobile approvals cannot share one runtime.
2. **Upstream credentials cross into child CLI processes.** Claude Code receives a temporary `0600` MCP config file holding the raw `gf_` token, and Codex receives `GENFEED_API_KEY` in its child environment.
3. **Mid-turn UI card lag.** Desktop polls `GET /v1/agent/threads/:id/turns/:turnId/cards` after every tool call and waits up to 5 seconds on turn completion to flush cards, instead of observing Genfeed MCP tool responses as they stream through a local gateway.
4. **Cold one-shot spawns and provider-name UI branches.** Stream-mode CLIs spawn cold processes per turn, UI controls branch on concrete runtime keys (`local/claude-cli`), and threads cannot switch providers mid-conversation or fork into parallel creative variations.
5. **Single-agent turns instead of a content-creation team.** Genfeed already models specialist content roles (`AgentType`), brand context, and saved catalog workflows, but local turns cannot yet fan out from a Content Orchestrator to dedicated content specialist child threads with reactive wakeup and a unified creative approval inbox.

## Decision

Extract a standalone, loopback-first local control-plane server package (`@genfeedai/local-server` in `packages/local-server`) inside the `genfeed.ai` monorepo rather than forking an external coding IDE.

### Architectural Boundaries

1. **Cloud / Self-Hosted Genfeed API stays authoritative.** Auth, organizations, Brand Kits, Library assets, billing/credits, generation providers, catalog workflows, and publishing remain on the selected Genfeed API. No local model inference and no local duplicate of the product Postgres database are introduced (consistent with [`ADR-DESKTOP-SURFACES-AND-AGENT-FILE-ACCESS.md`](./ADR-DESKTOP-SURFACES-AND-AGENT-FILE-ACCESS.md)).
2. **Loopback Control-Plane Server (`@genfeedai/local-server`).** Runs on `127.0.0.1` with an auto-selected port, owned by Electron Desktop when launched as a desktop app and runnable independently for localhost sessions.
   - **Durable local run store (`node:sqlite`, WAL mode):** Persists local run records, provider session bindings, append-only orchestration events, and pending approvals so UI reloads or restarts never lose active turn history.
   - **Last-Hop Genfeed MCP Gateway (`/mcp/up/genfeed`):** Every local agent process receives a short-lived, turn-scoped loopback token and points at `http://127.0.0.1:<port>/mcp/up/genfeed`. The gateway verifies the turn token, strips it, injects the real upstream Genfeed credential (`Authorization: Bearer <gf_...>`) plus thread/turn headers only on the final upstream hop, and revokes the binding immediately when the turn finishes or is cancelled.
   - **Desktop browser (`/mcp/browser`):** The same turn token reaches the browser of Genfeed Desktop, when the host has one. The server only parses calls; Electron main decides what needs the user's approval (`docs/agent-external-operator-threat-model.md`, "Desktop browser").
   - **Real-Time Structured Output Interception:** The gateway inspects successful Genfeed MCP tool responses inline (both JSON and Streamable HTTP SSE frames) and emits normalized media/copy/draft outputs immediately over the local event stream, removing the need to rely solely on post-hoc card polling.
   - **Scoped HTTP + WebSocket RPC surface:** Exposes health, gateway status, run history, and live event subscriptions over loopback, authenticated by a per-process session bearer token.
3. **Capability-Driven Provider Adapters (Phase 2).** Unify Claude Code, Codex, Antigravity, OpenCode, and future ACP agents behind one capability contract (`supportsWorkspaceFolder`, `supportsPersistentSession`, `supportsModelSwitch`, `supportsFork`, `supportsApprovalPassthrough`) so UI and orchestration never branch on provider names. Separate Genfeed thread identity from provider session references to enable mid-thread provider switching and parallel variation forking. The model choices for a local CLI come from that CLI on the user's machine (Claude Code's `initialize` reply, `codex debug models`, or the ACP session), never from a list Genfeed keeps; a CLI that reports none runs on its own default, and a model the CLI refuses fails the turn instead of moving it to a hosted model.
4. **Dedicated Content-Creation Agents (Phase 3).** Expose thread-scoped local orchestration tools (`/mcp/studio`) so a top-level Content Orchestrator can delegate parallel child threads to specialist content roles (Discovery/Hooks, Social Copy, Thumbnail/Visuals, Storyboard/Video, Local Video Finisher, Long-Form/SEO, Brand Architect) bound to catalog workflows and skills, with a keyboard-first Creative Decision Inbox for 3-up picks, storyboard gates, and publish confirmations.
5. **Content Studio Inspector & Multi-Surface Parity (Phase 4).** Pair the thread timeline with a content-native right-panel inspector (3-up variation picker, platform post previews, local video player), tighten desktop renderer cold-start and wire payload budgets, and enable optional remote/mobile approval access over the same authenticated RPC contract.

## Alternatives Considered

- **Forking an external coding-agent desktop app (rejected):** Brings tens of thousands of files of Git worktree, pull-request, issue-tracker, and Effect-TS infrastructure that diverge from Genfeed's Bun/TypeScript/Tailwind stack and sever shared access to `@genfeedai/contracts`, `@genfeedai/agent` cards, Brand Kit, and catalog workflows.
- **Keeping all orchestration inside Electron `ipcMain` (rejected):** Leaves raw `gf_` tokens exposed to child processes, prevents standalone localhost and remote/mobile clients from sharing the runtime, and keeps Electron's main process coupled to every agent transport.

## Consequences

- `packages/local-server` sits in package layer 6 (`scripts/architecture/check-package-layering.ts`), importing only lower-layer shared packages (`@genfeedai/contracts`, `@genfeedai/desktop-core`) and Node built-ins (`node:http`, `node:sqlite`, `node:crypto`).
- `apps/desktop` boots `LocalControlPlaneServer` at startup, routes Claude Code, Codex, and ACP turns through `/mcp/up/genfeed` with ephemeral turn tokens (never writing raw `gf_` keys to disk or child environments), and tears the server down cleanly on quit.
- Zero native C++ addons are added: `node:sqlite` (`DatabaseSync`) runs natively in Node 24+ and Bun without `electron-builder` native rebuild steps.
