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

## Operator keys for headless agents

A bot or automation cannot sit through a browser consent, so a platform
superadmin mints it an operator key from a signed-in session
(`POST /admin/operator-keys`, on an allowlisted IP, like every other admin
write). The agent sends it as a bearer token to `/mcp/admin`. Management
(mint, list, revoke) is not marked for operators, so an operator key or an
operator MCP session can never mint another key.

Decisions:

- **Read-only first.** A key can only call the reviewed `/admin/*` routes, and
  only with a read method. The first write attempt is refused with a clear
  message; write keys are a later, separate decision.
- **It is an ordinary hashed API key** (`metadata.kind = operator`) with the
  `admin` scope, so the existing revocation, expiry, optional IP pin
  (`allowedIps`) and usage tracking all apply. A revoked or expired key is
  refused on its next call. The plaintext is shown once; only a hash is stored.
- **The `admin` scope passes every route's baseline**, so the kind is what holds
  the key to the reviewed routes. Update and rotation carry the kind forward;
  a caller can never write `kind` or `operatorAccess` on their own key.
- **Identity is still re-checked on every call**: the owner must still be a
  platform operator. Demoting the owner ends the key as well as revoking it.
- **Bound to one organization**, the one the minter is signed in to, where they
  must own or administer it (the MCP role comes from that membership). Cross
  organization reach is the same `/admin/organizations/:id/...` path as OAuth.
- Keys expire in 90 days unless asked otherwise (365 at most).
