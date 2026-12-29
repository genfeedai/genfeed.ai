# @genfeedai/cli

[![npm version](https://img.shields.io/npm/v/@genfeedai/cli.svg)](https://www.npmjs.com/package/@genfeedai/cli)
[![CI](https://github.com/genfeedai/genfeed.ai/actions/workflows/ci.yml/badge.svg)](https://github.com/genfeedai/genfeed.ai/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

```
   ___            __             _    ___ _    ___
  / __|___ _ _   / _|___ ___ ___| |  / __| |  |_ _|
 | (_ / -_) ' \ |  _/ -_) -_) -_) | | (__| |__ | |
  \___\___|_||_||_| \___\___\___|_|  \___|____|___|

  > What image | video do you want to create? _
```

The Genfeed terminal content workspace. Use the interactive TUI for creative work and slash
commands, or the deterministic command tree for scripts and external agents.

## Last Verified

- **Date:** 2026-08-06
- **Implemented state source:** local `packages/cli/` commands and package metadata
- **Delivery state source:** GitHub issues/project metadata

## Dual-State Note

- **Implemented state:** command behavior documented here should match `src/commands/*`.
- **Delivery state:** roadmap/priority comes from GitHub Issues/Projects, not this README.

## Monorepo Location

The CLI lives in `packages/cli` inside the `genfeedai/genfeed.ai` monorepo. It is part of the root `packages/*` workspace and uses the same Turbo build, lint, test, and type-check flow as the other shared packages.

Root-level commands:

```bash
bun run build:cli
bun run test:cli
bun run type-check:cli
bun run dev:cli -- --help
```

Package-level commands:

```bash
bun run --cwd packages/cli build
bun run --cwd packages/cli test
bun run --cwd packages/cli type-check
```

## Requirements

- Node.js 24+
- A [Genfeed.ai](https://genfeed.ai) account (existing users can log in; new users can sign up from the CLI)

## Installation

Using bun (recommended):

```bash
bun add -g @genfeedai/cli
```

Using npm:

```bash
npm install -g @genfeedai/cli
```

## Quick Start

Open the interactive workspace:

```bash
gf
```

Inside it, normal text talks to the Genfeed agent and `/` commands perform direct actions:

```text
› Build a launch campaign for our new product
› /image cinematic product launch poster
› /workflow run weekly-content
› /credits buy 5000
```

The equivalent non-interactive commands are shell commands without a leading slash:

```bash
gf gen image "A futuristic cityscape at sunset"
gf gen video "A drone flying over mountains"
```

## Authentication

`genfeed` and `gf` share one command tree. The one-command path is browser login. No secret is pasted into chat:

```bash
genfeed login
```

That opens the app OAuth page (`/oauth/cli`), listens on localhost, checks `state`, and exchanges the code at `POST /auth/desktop/exchange` (PKCE S256, the same desktop exchange the web app already uses). The API key is written to `~/.gf/config.json`. `~/.gf` is mode `0700` and `config.json` is mode `0600`. There is no second credential file.

Show whether you are logged in, the stored organization, and the scopes of that key (scopes come from `GET /auth/whoami`):

```bash
genfeed auth status
```

Log out. Both commands remove the stored API key and the active brand. A `GENFEED_API_KEY` in the environment is a process override and is not cleared:

```bash
genfeed auth logout
genfeed logout
```

Create an account in the same browser flow:

```bash
gf signup
```

CI and other headless runs skip login. `GENFEED_API_KEY` overrides the key in `~/.gf/config.json` for that process, so the secret stays in the environment instead of shell history:

```bash
export GENFEED_API_KEY=gf_live_xxx
genfeed whoami
```

`--key` and `--interactive` remain for machines without a browser. Prefer `GENFEED_API_KEY` in CI. A key passed on the command line is stored in shell history.

```bash
genfeed login --interactive
```

Self-hosted login — point the browser flow at your own deployment:

```bash
genfeed login --api-url https://api.yourdomain.com/v1
```

Both URLs are saved to the active profile, so subsequent commands target the same deployment. The
web app URL serving `/oauth/cli` is derived from the API URL (`api.` → `app.`, or the API origin
when the API is path-mounted). Override it when your app lives somewhere else:

```bash
genfeed login --api-url https://yourdomain.com/api/v1 --app-url https://studio.yourdomain.com
```

The same values are settable outside login via `genfeed config set api-url <url>` /
`genfeed config set app-url <url>`, or the `GENFEED_API_URL` / `GENFEED_APP_URL` env vars.
`genfeed config show` prints the resolved app URL and marks it `(derived)` when it was inferred.

Check current user:

```bash
genfeed whoami
```

Logout:

```bash
genfeed logout
```

## Commands

### API Keys

List, create, rotate, and revoke API keys for headless and MCP access:

```bash
genfeed keys list
genfeed keys create -n "CI publisher" -p content
genfeed keys create -n "MCP agent" -p mcp
genfeed keys rotate <id>
genfeed keys revoke <id>
```

`create` takes a scope preset via `-p` (`mcp`, `read`, `content`, `full`) or an explicit `--scopes` list, plus optional `--expires-at`, `--rate-limit`, and `--allow-ip`. The secret is printed once, on creation and on rotation. `genfeed keys create -p mcp` still works after `genfeed login`.

### CLI Configuration

Inspect and edit the active profile:

```bash
genfeed config show
genfeed config path
genfeed config set api-url http://localhost:3010/v1
genfeed config reset --force
```

Settable keys: `agent-model`, `api-key`, `api-url`, `brand`, `fleet-host`, `fleet-port`, `org-id`, `persona`, `role`.

### Organizations

List your organizations:

```bash
gf organizations
```

Switch the active organization (also updates the default brand):

```bash
gf organizations select
```

Show the current organization:

```bash
gf organizations current
```

### Brands

List all brands:

```bash
gf brand list
```

Select active brand:

```bash
gf brand use <id-or-slug-or-label>
```

Show current brand:

```bash
gf brand current
```

The published `brands` spelling remains an alias, and `brand use` has an interactive picker when
the reference is omitted.

### Balance and credit checkout

`balance` is the fast read. `credits` owns credit-related actions:

```bash
gf balance
gf credits packs
gf credits buy 5000
gf credits history --limit 20
```

`gf credits buy` asks the API for a server-priced Stripe Checkout session and opens the hosted
checkout page. The CLI never accepts card data or a caller-supplied Stripe price ID. Use
`--no-open --json` to return the secure URL for a remote/headless session. Cryptocurrency checkout
is not advertised as supported; it remains a separate payments/compliance decision rather than a
CLI-specific payment path.

### Workflows

```bash
gf workflow list
gf workflow run weekly-content --inputs '{"topic":"launch"}'
gf workflow runs --status completed
gf workflow status <execution-id>
```

`workflow run` accepts an exact workflow ID, key, or label. Ambiguous labels are rejected before a
run is created.

### Image Generation

Basic generation:

```bash
gf gen image "Your prompt here"
```

With options:

```bash
gf gen image "Your prompt" --model google/nano-banana-2.1 --width 1920 --height 1080 --output ./image.jpg
```

Don't wait for completion:

```bash
gf gen image "Your prompt" --no-wait
```

The image command exposes the generation API's creative controls, including references, output
count, seed, style, format, mood, camera, lens, scene, lighting, negative prompt, blacklist, tags,
automatic model routing and priority, brand/fidelity modes, and prompt templates. Run
`gf gen image --help` for the complete list.

### Video Generation

Basic generation:

```bash
gf gen video "Your prompt here"
```

With options:

```bash
gf gen video "Your prompt" --model minimax/h3 --duration 5 --resolution 768P --output ./video.mp4
```

### Article Generation

Generate an article:

```bash
genfeed generate article "Write about AI marketing trends" --category marketing
```

Generate several at once, steered by keywords:

```bash
genfeed generate article "Write about AI marketing trends" --count 3 --keywords ai,marketing,seo
```

Generate long-form X article:

```bash
genfeed generate article-x "Write a founder update thread" --tone analytical --words 3000
```

Article generation is synchronous — the command returns the finished articles, so
there is nothing to poll. To re-read one later:

```bash
genfeed status <article-id> --type article
```

### Check Status

Check image status:

```bash
genfeed status <id>
```

Check video status:

```bash
genfeed status <id> --type video
```

Check article status:

```bash
genfeed status <id> --type article
```

### Assets and jobs

```bash
gf asset list --type image --limit 20
gf asset show <id>
gf asset download <id> --output ./asset.jpg
gf job status <id> --type image
```

`library` remains an alias for `asset`; the singular namespace keeps shell completion and nested
actions predictable.

### Agent Chat

Start the interactive Genfeed agent shell:

```bash
genfeed chat
genfeed chat --thread <thread-id>
genfeed chat --model deepseek/deepseek-v4.1-flash-1017
```

Send one non-interactive agent turn for Claude/OpenAI/OpenClaw-style tool use:

```bash
genfeed chat send "Plan a launch week content sequence" --json
genfeed chat send --thread <thread-id> --stdin < prompt.txt
genfeed chat send "Review this draft" \
  --attachment '{"url":"https://cdn.genfeed.ai/example.png","kind":"image"}' \
  --json
```

Answer a pending input request on an existing thread:

```bash
genfeed threads respond <thread-id> "Use the more technical angle" --json
```

### Turbo

```bash
genfeed turbo create -n 5 -p twitter,linkedin --topics ai,product --style professional
genfeed turbo list
genfeed turbo show <run-id>
genfeed turbo approve <run-id>
```

### Templates

```bash
genfeed template list
genfeed template create --label "LinkedIn Hook" --purpose prompt --content "Write a hook about {{topic}}"
genfeed template use <template-id> --variables '{"topic":"AI workflows"}'
```

### Scheduling and Insights

```bash
genfeed schedule optimal --platform twitter
genfeed insights
genfeed insights times --platform twitter
genfeed performance weekly
genfeed credits usage
genfeed posts list --platform twitter --status published
```

### Admin (super admins)

One-off admin work over the API, with no deploy and no direct database access.
`genfeed admin login` signs you in as a super admin in your browser and stores a
revocable session (no API key is created). Each call swaps that session for a
short-lived token. Admin routes also require your IP in the API's
`ADMIN_ALLOWED_IPS`.

```bash
genfeed admin login
genfeed admin status
genfeed admin notifications [--expect users posts]   # Discord bot ready? which operator channels have no ID (IDs are never shown)
genfeed admin pricing sync [--provider fal]       # queue the provider price import now
genfeed admin pricing report --attention          # models whose provider price needs review
genfeed admin pricing approve <model>             # preview the pending rates
genfeed admin pricing approve <model> --yes       # approve them
genfeed admin models fetch replicate <owner/name> --category video   # list a provider model now, as a pending model
genfeed admin models approve <model>            # preview approving it with its provider schema and rates
genfeed admin models approve <model> --yes      # approve it; every organization gets it unless turned off
genfeed admin models retire <model>             # preview retiring a model its provider removed
genfeed admin models retire <model> --yes       # retire it (the row stays, no successor)
genfeed admin providers retire <provider>       # preview retiring a provider and every platform model it serves
genfeed admin providers retire <provider> --yes # retire it; Fetch now, approval and its watcher refuse it
genfeed admin providers restore <provider>      # undo; its models come back one approval at a time
genfeed admin seed articles --owner-email you@x.com --brand-slug genfeed   # dry run
genfeed admin seed articles --owner-email you@x.com --brand-slug genfeed --yes
genfeed admin seed templates [--yes]                                      # platform (system) templates
genfeed admin seed workflows --brand-id <id> [--yes]                      # --all-brands for every brand
genfeed admin output-quality [--days 28] [--json]  # by week: results approved unedited, made again or failed, and credits per approved post
genfeed admin check-file <org> <asset>        # quality check of one finished image, voice, clip or video; looking at the file is free
genfeed admin check-file <org> <video> --clips <id> <id>   # also look for each clip of a joined video, in order
genfeed admin check-script <org> <brand> --topic "<text>" --script-file script.txt   # quality check of one script
genfeed admin brand show                          # system brand kit
genfeed admin brand update <revision> --file draft.json --updated-at <iso>
genfeed admin brand approve <revision> --updated-at <iso>
genfeed admin marketplace listings                # store listings waiting for review
genfeed admin marketplace approve <listing>       # preview; add --yes to publish it
genfeed admin marketplace reject <listing> --reason "<text>" --yes
genfeed admin warmup link list <account>          # private links with view and claim-click counts, and the drafts a link can show
genfeed admin warmup link mint <account> --post <draft> [<draft>...] [--days 14] --yes   # prints the address once; no email is sent
genfeed admin warmup link revoke <account> <link> --yes
genfeed admin warmup link extend <account> <link> [--days 14] --yes
genfeed admin logout                              # revoke the session
```

The `marketplace` commands call the marketplace API with the same super admin
token. Its URL is derived from the profile API URL (`api.example.com` becomes
`api.shop.example.com`); pass `--marketplace-url <url>` to override it.

### Local AI bridge for the browser extension

```bash
gf host install                      # register the native host with Chrome, Chromium, Brave and Edge
gf host install --extension-id <id>  # also allow another extension ID (for example a Chrome Web Store build)
gf host provider add openai-api --model <model>   # optional bring-your-own-key provider (key stays in ~/.gf/host)
gf host status                       # where it is registered and which providers it finds (nothing is run)
gf host uninstall [--purge]
```

The host only relays text actions from the Genfeed extension to your own Claude Code, Codex or Gemini CLI (or a saved API key). It never calls Genfeed and reads no Genfeed credentials. Genfeed cloud stays the default; the extension uses the host only for the fallback provider you choose in its settings.

## Options

### Global Options

| Option | Description |
|--------|-------------|
| `--json` | Output as JSON (for scripting) |
| `--help` | Show help |
| `--version` | Show version |

### Generation Options

| Option | Description |
|--------|-------------|
| `-m, --model <model>` | Model to use |
| `-b, --brand <id>` | Override active brand |
| `-o, --output <path>` | Download to file |
| `--no-wait` | Don't wait for completion |

### Image-specific Options

| Option | Description |
|--------|-------------|
| `-w, --width <px>` | Image width |
| `-h, --height <px>` | Image height |

### Video-specific Options

| Option | Description |
|--------|-------------|
| `-d, --duration <sec>` | Video duration |
| `-r, --resolution <res>` | Resolution (720p, 1080p, 4k) |

### Article-specific Options

Article generation is synchronous, so `--no-wait` does not apply. By default,
articles use the active brand; pass `--brand <id>` to override it.

| Option | Description |
|--------|-------------|
| `-b, --brand <id>` | Override active brand |
| `-c, --count <n>` | Number of standard articles (1-4) |
| `--category <cat>` | Article category |
| `--keywords <list>` | Comma-separated keywords |
| `--tone <tone>` | Tone of voice (`article-x` only) |
| `--words <n>` | Target word count, 2500-10000 (`article-x` only) |
| `--no-header-image` | Skip the header image (`article-x` only) |

Image and video generation waits check durable API status before subscribing to live
updates, then check every two seconds while unfinished. Socket interruptions and
missed events recover through these reads without starting another generation.
The existing five-minute image and ten-minute video deadlines include status reads;
on timeout, use `gf status <id> --type image` (or `video`) to inspect the original job.
Authentication and access errors stop the wait immediately.

## Scripting

Use `--json` for machine-readable output:

Get image URL:

```bash
URL=$(genfeed generate image "prompt" --json | jq -r '.url')
```

Check status programmatically:

```bash
STATUS=$(genfeed status abc123 --json | jq -r '.status')
```

## Agent Integration

The Genfeed CLI is designed for use by AI agents and automation tools.

### Non-Interactive Authentication

An agent on a machine with a browser runs `genfeed login` and waits for the human to approve. It does not ask for a pasted secret.

CI injects the key from a secret store. No login step is required:

```bash
export GENFEED_API_KEY=gf_live_xxx
```

### JSON Output

All commands support `--json` for machine-readable output:

```bash
genfeed generate image "A sunset over mountains" --json
genfeed generate video "Product demo" --json
genfeed brands --json
```

### Async Operations

Use `--no-wait` to get an ID immediately without waiting for completion:

```bash
# Start generation and get ID
ID=$(genfeed generate image "prompt" --no-wait --json | jq -r '.id')

# Poll for completion
genfeed status $ID --json
```

### Agent Usage Example

```bash
# Authenticate in a browser. Do not paste the key into chat.
genfeed login

# Generate an image
RESULT=$(genfeed generate image "Professional headshot, studio lighting" --json)
IMAGE_ID=$(echo $RESULT | jq -r '.id')

# Check status
genfeed status $IMAGE_ID --json

# Publish to social media
genfeed publish $IMAGE_ID --platforms twitter,linkedin --json
```

### External LLM Tooling Example

```bash
# One-shot agent turn from an external model/tool runner
genfeed chat send "Generate 3 LinkedIn post ideas for our AI launch" --json

# Continue the same thread on the next tool call
genfeed chat send --thread thread_123 "Turn idea 2 into a full post" --json

# Resolve a structured follow-up question from the agent
genfeed threads respond thread_123 "Target early-stage SaaS founders" --json
```

### MCP Server

For richer integration, connect directly to the Genfeed MCP server:

```
Endpoint: https://mcp.genfeed.ai/mcp
Transport: Streamable HTTP
Auth: Bearer token (API key)
```

See the [MCP documentation](https://mcp.genfeed.ai/v1/docs) for details.

## Configuration

Config is stored in `~/.gf/config.json`. The directory is created as mode `0700` and the file as mode `0600`. Existing installs keep this path; the CLI does not also write `~/.genfeed/credentials`.

```json
{
  "activeProfile": "default",
  "profiles": {
    "default": {
      "apiUrl": "https://api.genfeed.ai/v1",
      "appUrl": "https://app.genfeed.ai",
      "role": "user",
      "agent": {
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "lastThreadIdByOrganization": {}
      },
      "defaults": {
        "imageModel": "google/nano-banana-2.1",
        "videoModel": "minimax/h3"
      }
    }
  }
}
```

### Environment Variable Overrides

| Variable | Description |
|----------|-------------|
| `GENFEED_API_KEY` | CI override. Replaces the API key stored in `~/.gf/config.json` for the current process. Do not put the secret on the command line. |
| `GENFEED_API_URL` | API base URL |
| `GENFEED_APP_URL` | Web app URL serving `/oauth/cli` (derived from `GENFEED_API_URL` when unset) |
| `GENFEED_TOKEN` | Auth token |
| `GENFEED_ORGANIZATION_ID` | Organization ID |
| `GENFEED_USER_ID` | User ID |
| `GENFEED_AGENT_MODEL` | Default agent model for `chat` / `chat send` |

## Contributing

Contributions are welcome! Please see the monorepo [CONTRIBUTING.md](https://github.com/genfeedai/genfeed.ai/blob/master/CONTRIBUTING.md) for guidelines.

## License

MIT

### Edit in the Desktop terminal

Run these commands from the workspace folder. Inputs and outputs stay inside
that folder. Each command prints the job and its receipt as JSON. It never
uploads the result or replaces an existing output.

```sh
gf edit trim source.mov clip.mp4 --start 2.5 --duration 6
gf edit render scene.tsx animation.mp4 --width 1080 --height 1920 --frames 150
```

Install FFmpeg and ffprobe locally. Trimming uses H.264 and keeps the first
audio track if present. For custom Remotion and Three.js code, run the
[isolated coordinator](../../scripts/visual-code/README.md) on local Linux
or in a local Linux VM with authenticated loopback forwarding to port 8789.
Set the matching `VISUAL_CODE_RENDERER_TOKEN` in the terminal. Use a
self-contained VisualComposition with no staged assets. Rendering uses 30 fps
for up to 30 seconds. An unavailable sandbox stops the command. No source
runs in the terminal process. Local outputs are limited to 64 MiB.
