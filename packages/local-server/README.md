# `@genfeedai/local-server`

Loopback local control-plane server for Genfeed Desktop and localhost agent sessions.

See `docs/architecture/ADR-DESKTOP-LOCAL-CONTROL-PLANE.md`.

## Responsibilities (Phase 1)

- `LocalRunStore` (`node:sqlite`, WAL mode): persists local agent runs, provider session bindings, append-only orchestration events, and intercepted structured MCP outputs.
- `McpGatewayRegistry`: mints and revokes short-lived, turn-scoped loopback tokens (`gfl_...`) verified in constant time.
- `LocalControlPlaneServer`: serves `127.0.0.1` HTTP endpoints including the last-hop Genfeed MCP Gateway (`/mcp/up/genfeed`) that injects real upstream credentials only on the final upstream request and intercepts structured media/draft outputs inline.
