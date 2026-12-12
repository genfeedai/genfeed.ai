# Local development hosts

Clean Portless HTTPS routes are the canonical interactive-development contract:

- `https://app.genfeed.localhost`
- `https://website.genfeed.localhost`
- `https://docs.genfeed.localhost`
- `https://api.genfeed.localhost`
- `https://files.genfeed.localhost`
- `https://mcp.genfeed.localhost`
- `https://notifications.genfeed.localhost`

Install or verify the required startup service once per development machine:

```bash
bun run dev:setup
```

The command is idempotent. It uses the repository-pinned Portless dependency,
installs HTTPS on port `443` with `.localhost` routes, disables hosts-file
synchronization, and verifies the resulting service status. Administrator
approval may be required to install the startup service and trust the local CA.
Run `bun run dev:doctor` for a read-only verification of the installed service.

Linked worktrees automatically add their branch prefix to every route. The
repository runner derives sibling URLs from each process's `PORTLESS_URL`, so
one worktree never mixes its app with another worktree's API.

The runner explicitly enables TLS on port `443` and disables hosts-file
synchronization. Portless performs the one-time local CA trust needed for
browser-valid HTTPS and never edits `/etc/hosts`.

Browser API and auth calls use the app's same-origin `/v1` route; Next.js
proxies those requests to the derived API route. This keeps Better Auth cookies
scoped to the app/worktree host. Server-to-server calls use direct derived
Portless service routes.

Fixed ports remain available only through `bun run dev:debug:*`. The
`run-service.ts` adapter injects app `3000`, API `3010`, and
notifications/websockets `3111` when `PORTLESS_URL` is unset; canonical
environment files contain the clean HTTPS service origins and
`bun run env:sync local` distributes those origins to app and service env files.

### Root scripts

| Command | Role |
| --- | --- |
| `bun run dev:setup` / `dev:doctor` | Machine Portless HTTPS contract |
| `bun run dev:backend:min` | api + files + notifications + workers |
| `bun run dev:backend` | Full backend |
| `bun run dev:web` | App → `https://app.genfeed.localhost/` |
| `bun run dev` | Full stack |
| `bun run dev:debug:*` | Explicit fixed-port escape hatch |

Package **`dev`** is Portless; **`dev:process`** is the Portless child (and
fixed-port process without `PORTLESS_URL`).

Plain `localhost` remains valid for Docker/self-hosted loopback, health checks,
CI web servers, and tests where cookie/host isolation is irrelevant. Deployed
and containerized notifications continue to use port `3011`.

Keep `local.genfeed.ai` only for compatibility checks such as allowed origins,
cookie permissions and network guards. Use the Portless hosts above for new
development defaults. See the [contribution guide](../CONTRIBUTING.md) for
setup and fixed-port debugging.
