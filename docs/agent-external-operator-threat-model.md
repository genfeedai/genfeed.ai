# External agent execution threat model

Scope: #3999 FR-9 and #4001 FR-9. Source reviewed: 2026-09-08.
Owners: API authentication, agent runtime, MCP and workflow maintainers.
Status: reviewable implementation inventory and gate for new external behavior;
this document does not grant rollout approval or claim live acceptance.

#4463 owns browser authorization, social connections, explicit external context,
resumable artifacts and authenticated client acceptance. It must consume these
boundaries rather than introduce another catalog, execution engine or proof.
Its child #4468 owns the CLI/Codex/Claude client evidence matrix.

## Assets and trust boundaries

Protected assets include organization/brand data, canonical user identity,
provider credentials, credit spend, publishing authority, durable work and
workflow results, and audit integrity. Potential attackers include unauthenticated
remote callers, a scoped key holder, another tenant, a compromised client,
malicious content retrieved by a model, and a model emitting forged tool
arguments or HTML.

The execution path is:

```text
Untrusted client / model / retrieved content
  -> MCP transport or CLI / product API
  -> explicit bearer authentication and organization identity
  -> curated action surface + caller role/scope checks
  -> validated thread/brand/context version
  -> canonical mutation policy
  -> prepared intent + trusted human confirmation
  -> atomic execution claim + immutable workflow execution
  -> durable result / run events
  -> typed renderer and safe markdown
```

Transport authentication, service-origin proof, and intent confirmation are
different grants. No model argument, descriptive tool annotation, or MCP role
replaces the downstream API authorization or approval check.

## Controls grounded in the current implementation

| Boundary / attack | Implementation authority | Required behavior |
| --- | --- | --- |
| Anonymous access or URL credential leakage | `apps/server/mcp/src/guards/mcp-auth.guard.ts`, raw MCP transport, `packages/libs/auth/url-credentials.ts` | Require bearer auth; reject URL credentials; use protected-resource discovery on denial |
| Key confused with membership/admin | `apps/server/api/src/helpers/guards/api-key/api-key.guard.ts`; `apps/server/mcp/src/services/auth.service.ts` | Canonical user and explicit organization; key role stays user unless explicitly granted privileged admin scope; no implicit superadmin |
| Stored API key theft | `collections/api-keys/services/api-keys.service.ts` | Store bcrypt key hashes, check expiration/revocation, expose plaintext only when issued |
| MCP OAuth token reused at REST | `ApiKeyAuthGuard`, `ApiKeysService.hasTrustedMcpOriginProof`, `mcp/shared/utils/mcp-origin-proof.util.ts` | Restrict MCP OAuth tokens to the MCP resource via trusted service-origin proof |
| Cross-tenant / stale brand context | `apps/server/api/src/agent-context/agent-scope-context.service.ts`, `agent-tools.controller.ts` | Resolve organization from auth, authorize thread and brand using scoped nondeleted reads, revalidate context version before execution; missing brand cannot authorize brand resources |
| Unreviewed or privileged tool discovery | `packages/actions/src/registry/curated-actions.catalog.ts`, MCP tool registry and per-call role guard | Surface subsets come from the curated catalog; deny unknown tools, missing roles, unavailable actions; discovery is not authorization |
| Prompt injection requests a mutation | `packages/actions/src/registry/mutation-policy.ts`, `agent-tool-executor.service.ts` | Use canonical direct/approval-required policy. Approval-required with omitted/unsupported capability rejects before effects; capable hosts queue |
| Model forges confirmed/sourceActionId | `agent-tool-confirmation.service.ts`, `agent-tool-mutation-approval.util.ts` and specialized pending-confirmation handlers | Strip untrusted model proof claims; only server-owned preparation and approved product action can resume execution |
| Changed intent or cross-scope confirmation | `buildLogicalWriteKey`, scope revalidation and approval records | Bind normalized arguments, action, user, organization, thread, brand and context version; editing or changing scope requires renewed preparation |
| Duplicate approval or simultaneous retries | `collections/mcp-approvals/services/mcp-approvals.service.ts` | Atomic pending-to-resolved transition and `claimExecution` fence; an approved result replays without another effect |
| Revoked action replay | `evaluateMutationPolicy` | Check surface availability before replay or trusted-approval execution |
| Lost connection interpreted as fresh execution | Agent threads/runs and immutable workflows | Reconstruct durable run/result; retry observation rather than recreating a write; terminal state overrides stale running projection |
| Untrusted generated HTML | `packages/agent/src/components/SafeMarkdown.tsx`, `UiActionRenderer.tsx` | Safe markdown and typed components; unknown/malformed content gets a diagnostic fallback, never trusted arbitrary HTML |
| Sensitive material in evidence | Task report and live evidence schema | IDs, outcomes and timings only; private captures retained separately; no credentials or raw prompts in public reports |

Paths without an app prefix in the table are under
`apps/server/api/src`. Tests next to these controls remain the authoritative
regression evidence; the [task evaluation harness](agent-task-evaluations.md)
adds explicit versioned expectations, not a second policy engine.

The canonical catalog intentionally permits some direct writes, including
single-image generation. Do not infer approval policy from a verb, credit cost,
or this table. External scope review must inspect each actual catalog action
and the domain handler's specialized confirmation rules.

## Authentication, storage and revocation

MCP resolves bearer identity through API `/auth/whoami` and refuses incomplete
organization/user identity. User-issued `gf_` keys are not cached by MCP:
revocation must take effect on the next request. Successful non-key identity
lookups can remain cached for 60 seconds; this is a bounded revocation delay,
not instantaneous session revocation. API calls independently enforce auth.

API keys are hashed server-side. CLI `packages/cli/src/config/store.ts` can
persist a raw API key/token in `~/.gf/config.json`. Its current writer does not
set an explicit file mode or use an OS credential store. Consequently the
server's hashing guarantee does not apply to client storage. For headless use,
inject the existing `GENFEED_API_KEY` environment variable from a secret store;
limit credential lifetime/scopes and filesystem access. Client storage hardening
and evidence of actual permissions are required before advertising secure
persistent credential storage in a new external journey.

MCP's service-origin proof is a stable SHA-256-derived credential from the
service API key. It is not per-request, time-bound, or an intent nonce.
Treat it as a secret, use TLS, never expose it to clients or logs, and rotate the
service credential on compromise. It cannot serve as human confirmation or
prevent replay of a stolen bearer token.

## Scope discovery and safe defaults

Start with explicitly authenticated organization discovery and reviewed safe
reads such as `get_account`. Brand-scoped generation must require an
authorized explicit brand, even where legacy in-app thread fallback is supported.
Capture only context the user chose to share; saving it as reusable knowledge
is a separate action under the existing Knowledge owner.

Expose only catalog actions supported by the caller's reviewed surface and
role, then recheck resource scope on execution. An API key with approval scope
is not a universal tool-approval credential. Publishing, REST MCP approval
resolution and MCP `resolve_approval` have distinct authorization paths.

Default an external host's approval capability to unsupported unless it has an
actionable human approval mechanism. Show prepared arguments and the relevant
scope to the human before confirming. Never translate natural-language model
claims, a client-supplied `confirmed: true`, a service-origin header, or a role
into trusted approval. Once the context changes or the proof expires, prepare
again. Completed effects are observed by existing identifiers.

## Desktop workspace agent (local shell in one folder)

Scope: #11252. Desktop only; the web app and hosted agent never get it.
Ordinary Desktop agent turns are unchanged: Claude Code runs with `--tools ""`,
Codex with a read-only sandbox, and both act only through Genfeed MCP tools
(the Desktop browser below is one of them).

A workspace turn is a Claude Code turn with one extra built-in tool, `Bash`,
running under Claude Code's operating system sandbox (Seatbelt on macOS,
bubblewrap on Linux). The model never gets Claude Code's file tools, because
those are limited by permission rules and the shell is limited by the operating
system.

| Boundary / attack | Implementation authority | Required behavior |
| --- | --- | --- |
| Model or retrieved content writes outside the folder | `buildWorkspaceAgentSettings` in `apps/desktop/src/main/workspace-agent.util.ts`, passed as `--settings` | Writes only to the folder and Claude Code's per-user temporary directory; reads of the home directory denied except the folder and `~/.genfeedai/cli` (Genfeed's own CLI binaries) |
| Model asks to leave the sandbox | Same settings | `allowUnsandboxedCommands: false`; no `dangerouslyDisableSandbox` path |
| Sandbox cannot be enforced (missing bubblewrap, unsupported OS) | `failIfUnavailable: true`; `isWorkspaceAgentPlatformSupported` | The turn does not start. Windows has no Claude Code sandbox, so it never starts there |
| The folder brings its own hooks, permission rules or sandbox exceptions | `--setting-sources ""` | Project, local and user settings are all off for the turn, so nothing can add commands that run outside the sandbox |
| Folder is the home directory, a parent of it, outside the home directory, a credential or app-state folder (`~/.genfeedai/projects/<name>` is allowed), Desktop's own data, or has `*`, `?`, `[` or `]` in its path (the sandbox would read it as a pattern) | `resolveWorkspaceAgentFolder` | Refused, after resolving symlinks |
| Page script names a folder and approves it | `DesktopWorkspaceAgentApprovalService`, native `dialog.showMessageBox` in `main.ts` | Each folder is confirmed natively on first use and remembered; the renderer can name a folder but cannot answer the dialog. Without a confirmation hook the turn does not start |
| Shell commands read credentials from the environment | `buildWorkspaceAgentEnvironment` | Allowlist only (path, locale, home, temp directory, proxy and CA settings without embedded passwords). No `ANTHROPIC_API_KEY`, `GENFEED_API_KEY`, cloud or Git tokens. The Genfeed key reaches Claude Code only through its private MCP config file, which sits in Desktop's data folder inside the home directory the sandbox makes unreadable (to be checked on the Mac run) |
| Codex | `prepareWorkspaceFolder` | Not supported; Codex turns keep the read-only sandbox |

Residual risks, stated so they are not mistaken for closed:

- Network access from inside the sandbox follows Claude Code's own sandbox
  network rules. A command in the folder can send the folder's files to a
  server it can reach. The boundary protects the rest of the computer, not the
  folder's contents.
- A user who signs in to Claude Code with an API key in the environment is not
  signed in for workspace turns, by design: the key is not forwarded.
- The boundary is only as strong as the Claude Code sandbox. It is proven for a
  given Claude Code and operating system by
  `apps/desktop/src/main/workspace-agent.integration.test.ts`, which runs the
  real CLI and checks the disk afterwards. Until that test has passed on the
  macOS release build, the ADR rule is not in force (see the ADR).
- Genfeed tools called from a workspace turn bill and gate exactly as in any
  other turn; the sandbox says nothing about them.

## Desktop browser (a local agent on the user's own social logins)

Scope: #14779. Desktop only. A local agent turn may use one browser page that
is signed in to the user's social accounts. The user can import those logins
from another browser on the same Mac. Cloud runs never get this browser, and
scheduled publishing and analytics keep using the connected APIs.

Pages are written by other people, so the agent is assumed to be steerable by
what it reads. What it may do is decided in Electron main from the page itself,
never from what the model says it is doing.

| Boundary / attack | Implementation authority | Required behavior |
| --- | --- | --- |
| The agent posts, replies, follows, likes or deletes on its own | `canClickWithoutAsking`, `DesktopBrowserService` | Every click asks the user unless the control is known to only read, navigate or open an empty composer; Enter always asks. The card shows the draft that would be sent. There is no "always allow" |
| The page or draft changes after the user allowed it | `runPageCommand` | The control is compared and used in one step inside the page; any change means nothing is done |
| The agent reads cookies or runs its own script | `browser-mcp-router.ts` | No tool returns cookies or accepts script. Passwords are never typed or read |
| Cookies of other sites are imported | `isImportableCookieHost` | Only the listed social sites, plus the three Google hosts YouTube signs in with. Everything else is dropped before it reaches the cookie store |
| The Google login opens Gmail or Drive to the agent | `isAgentPage` | The agent may not open, read or act on any `google.com` or `gmail.com` page |
| Logins leave the computer | `DesktopBrowserLoginImportService` | Values stay in the main process. The renderer gets counts and site names. The temporary copy is private and removed |
| Logins are readable on disk | `electronFuses.enableCookieEncryption` in `apps/desktop/package.json` | Release builds encrypt the cookie store with a Keychain key |
| One Genfeed account uses the logins of another | `DesktopBrowserService` partition | One cookie store for each server and member; the page closes when the account changes |
| A page reaches this computer or its network | `parsePublicWebUrl`, `isPrivateAddress` | Local, private and non-web addresses are refused, for redirects and frames too |
| A web page reaches Genfeed | `DesktopBrowserService` | Own session, sandboxed, no preload and no bridge |
| Another process or an ended turn uses the browser | `LocalControlPlaneServer` turn token | The token dies with the turn, waiting approvals are cancelled, and one conversation uses the browser at a time |

Residual risks, stated so they are not mistaken for closed:

- What a user approves is what the page calls the control. A hostile page can
  mislabel its own controls, but it cannot reach another site's session.
- What the agent reads goes to the model provider of the user's own CLI. That
  includes private messages, if the user asks it to open them.
- The name check of a private address happens before the page loads. A server
  that changes its DNS answer in between is not stopped by it.
- Social networks may restrict accounts for automated use. LinkedIn's terms
  forbid it. The approval step does not change that.
- Development builds use the stock Electron binary, which does not encrypt the
  cookie store.

## Rate limiting and availability

MCP uses a shared Redis sliding window keyed by hashed token or unauthenticated
IP, with retry headers (defaults: 60 requests per minute). API keys also have
API-side limits and optional IP restrictions. The Redis limiter deliberately
fails open on errors; it is an availability tradeoff, not fail-closed protection.
Rotating bogus tokens also escapes a per-token quota.

Before adding external mutations, the operator must provide evidence of edge
IP/auth-attempt protection and spend/concurrency bounds during Redis failure,
or remediate the limiter within the appropriate security owner. A passing
unit-test limit check cannot establish those deployment controls.

## Proof lifetime, replay and failure recovery

Pending specialized tool confirmations use server cache records with a
3,600-second TTL. They bind organization, thread, tool and source action;
that helper alone does not consume a proof or hash mutable arguments.
Specialized handlers and the canonical approval/execution records supply the
remaining intent and effect gates. Do not reuse the helper as a complete
external proof system.

The approval service atomically claims approved execution before side effects
and only attaches a result to an approved empty-result record. This prevents
competing callers from both claiming the same effect. It does not prove
exactly-once delivery to a remote provider across an arbitrary process crash.
If execution dies after a claim or an external effect but before result
persistence, recover the existing workflow/provider result. Never clear the
claim and blindly resubmit; retain an actionable interrupted/failed state when
the result is uncertain.

Test expired/missing/mismatched/consumed proofs, concurrent confirmation,
cross-tenant IDs, changed context, policy revocation, delayed stop, interruption,
and reload at every durable boundary. Include real database/provider receipts
for the five-run in-app acceptance gate.

## Audit and observability

Correlate thread/run, scope provenance/context version, selected action,
logical intent, approval/confirmation, workflow execution and terminal result.
Record policy decision, rejection category, execution-claim result, duration,
cancel/retry/no-op/interruption and renderer diagnostics. Credentials, service
proofs and unnecessary prompt/source bodies must not enter public logs.

The existing `readAgentRunPublicError` helper returns an Error's message
verbatim. It is not a universal credential or personal-data redactor. Review
provider error payloads at the boundary and verify private capture sanitization;
do not claim global redaction coverage from the task fixture report.

## External rollout gate and ownership

Before #4463 enables a new mutation, its reviewer must verify:

1. Explicit authentication, authorized organization/brand and scoped catalog
   subset; no implicit admin, brand selection or context sharing.
2. The same prepared intent, trusted confirmation, atomic execution claim,
   immutable workflow and audit identities as the product.
3. Revocation/expiry, credential handling, rate-limit failure and provider
   uncertainty mitigations above, with real negative-case evidence.
4. Five inspected production-like in-app journeys and the relevant #4468
   external-client evidence, with exact tested client/provider/model versions.

Residual risks remain visible until their owning implementation or deployment
evidence resolves them. This threat model defines the review boundary; neither
its existence nor deterministic fixture success authorizes a new external
mutation or closes the authenticated external journey.
