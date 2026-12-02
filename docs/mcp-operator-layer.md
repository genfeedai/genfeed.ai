# MCP operator layer

Decision record, 2026-12-02. The operator layer is `/mcp/admin`: the tools
`get_operator` and `manage_operator` let a platform operator read and change any
organization from an agent. It is not the REST admin surface and not the private
console MCP.

## Identity gates it, not the IP allowlist

`/admin/*` routes need a caller on `ADMIN_ALLOWED_IPS`. An MCP call can never
meet that: a hosted agent calls from a vendor data-center address, and the MCP
server declares its end client unknown (`Forwarded: for=unknown`) so that no
admin power is ever granted from its own address. Pinning an agent's IP would
also lock out Claude's connector, whose calls come from Anthropic's network.

So a route reviewed for operators (`@McpOperatorAccess()`, passed through
`AdminAccessGuard`) accepts an operator session instead of the IP check. The
session must:

- come from the admin consent, which only a platform superadmin gets
  (`users.platformRole = SUPERADMIN`; on Cloud also a verified staff email),
  never an organization owner;
- hold the `admin` scope, which is issued on `/mcp/admin` only;
- belong to a user who is still a platform operator on this call. Demotion,
  a ban or deletion stops the next call, not the next consent.

Every other `/admin/*` route keeps the IP allowlist. An operator session can
reach only the routes marked reviewed: organizations, apps, brands, members,
credits and Brand OS approval.

## Writes preview first

`manage_operator` changes nothing on the first call and returns the diff. The
same call with `confirmed: true` applies it. A credit grant carries a retry key
derived from the organization, size, expiry and reason, so a repeated confirmed
call never adds credits twice; a second grant of the same size needs a new
reason. Creating a brand whose name already exists is refused, so a retry does
not duplicate it. Each operator call is logged with the acting user and the
organization; credit grants also keep the operator on the ledger row.

## Self-hosted

A self-hosted install has no staff domain. Its first real account (not the
seeded local identity) becomes the platform superadmin when it is created, and
that account can connect to `/mcp/admin` for its own install. An install that
already has accounts and no superadmin sets the role by hand:

```sql
UPDATE users SET "platformRole" = 'SUPERADMIN' WHERE lower(email) = lower('you@example.com');
```
