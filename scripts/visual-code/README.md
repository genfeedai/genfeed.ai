# Visual-code renderer

Operator setup and recovery: [deployment guide](../../apps/docs/content/self-host/visual-code-renderer.mdx).
Creator/API behavior: [Motion guide](../../apps/docs/content/guides/visual-code.mdx).

The coordinator is a trusted Linux-only service. Submitted source executes only inside its fixed, isolated runsc image. Required configuration is `VISUAL_CODE_STATE_DIR` (persistent private0700 directory) and `VISUAL_CODE_RENDERER_TOKEN` (32+ characters). Start with `node scripts/visual-code/coordinator.mjs`. One process holds the state lock; maximum concurrency is two jobs. State admission stops at16GiB; no automatic receipt deletion. Keep provider/application credentials off this host.

Run protocol/coordinator units with `node --test scripts/visual-code/*.test.mjs`. Actual isolation acceptance requires Linux, installed runsc/Docker/FFmpeg and the built image: `node scripts/visual-code/isolation-acceptance.mjs`. Its artifacts include media, probe metadata, container diagnostics and evidence.json. MacOS unit tests do not prove runsc isolation.

## Connected local acceptance

The ordinary API Library fixture uses captured queues and canned renderer responses.
The opt-in `visual-code-local-runtime.integration.spec.ts` instead connects the existing
service graph to an exclusively disposable PostgreSQL database, an owned real Redis
broker, the real Linux runsc coordinator, and `LocalStorageProvider` disk bytes.
Only the LLM dispatcher is scripted; its usage and inspection verdicts are synthetic.
This establishes local transport, media, revision and settlement behavior, not paid
provider quality, production storage selection, browser authentication or deployment.

Run tests and typechecks on the designated verification host. The coordinator requires
Linux, Node 26, runsc registered with Docker, the fixed renderer image, ffmpeg/ffprobe,
and authenticated ready health through an owned loopback forward. Never substitute
runc or weaken container restrictions. Create input media once in a new private root:

```sh
node scripts/visual-code/create-fixture-media.mjs "$VISUAL_CODE_LOCAL_MEDIA_DIR"
```

The operator must confirm exclusive disposable database/container ownership and provide
`DATABASE_URL` (loopback database name includes `test`) and these six explicit values:
`VISUAL_CODE_LOCAL_RENDERER_URL`, `VISUAL_CODE_LOCAL_RENDERER_TOKEN` (32+ characters),
`VISUAL_CODE_LOCAL_REDIS_URL` (loopback port and numeric DB),
`VISUAL_CODE_LOCAL_ARTIFACT_DIR`, `VISUAL_CODE_LOCAL_MEDIA_DIR`, and
`VISUAL_CODE_LOCAL_ACCEPTANCE=1`. Directories must be absolute, existing and free of
symlinks. Renderer HTTP URLs cannot contain userinfo, query, hash or non-root paths.
Redis URLs cannot contain userinfo, query or hash. No provider secrets are required.

Before execution, write private `runtime-preflight.json` at the artifact root with
exact keys `gitHead`, `platform`, `nodeVersion`, `ffmpegVersion`, `ffprobeVersion`,
`runscVersion`, `imageId`, `dockerRuntime`, `rendererVersion`. Record actual observations:
current candidate SHA, Linux, Node 26, first trimmed version lines, Docker image SHA256,
runsc and the `RENDERER_VERSION` of `protocol.mjs`. The suite rejects missing, malformed or stale preflight;
it also rejects changes to this file during a run. Health still requires a live check.

```sh
# cwd apps/server/api; only after owned migrated DB and dependency preparation
VISUAL_CODE_LOCAL_ACCEPTANCE=1 bunx vitest run --config vitest.config.e2e.ts \
  test/integration/visual-code/visual-code-local-runtime.integration.spec.ts
# dedicated Linux VM; copied scripts must match the candidate commit
VISUAL_CODE_ARTIFACT_DIR="$VISUAL_CODE_ISOLATION_ARTIFACT_DIR" \
  VISUAL_CODE_ACCEPTANCE_HEAD="$CANDIDATE_SHA" \
  node scripts/visual-code/isolation-acceptance.mjs
```

Without explicit opt-in the connected suite reports its prerequisite skip. Enabled
runs fail on unavailable prerequisites; there is no canned fallback. Each case retains
an independent UUID directory containing source, actual previews/outputs, ffprobe,
revision snapshots, redacted evidence and preflight hash. Cleanup removes only owned
DB seeds and prefixed queues; retained media and renderer receipts remain for manual
inspection. Linux isolation separately records image/runtime/container facts and real
network, host-file, credential, install and deadline denials. Inspect saved MP4/stills
and record their paths/hashes and honest results alongside exact-head CI. Synthetic
provider evidence cannot close all Studio/agent/auth entrypoint acceptance.

## Movement report

`motion-analysis.mjs` decides which frames a preview shows and what it reports about movement. For a request with an MP4 output the runner first renders up to 112 frames at 320 pixels, at irregular steps so a loop cannot line up with the sampling. It compares them, then narrows the strongest jumps down to the exact cut and confirms long still stretches with extra frames. After that it renders up to 8 full-size stills: first, last, both sides of the strongest cuts, the rest spread out. The result carries `motion: { stillSpans, cuts }` in frame numbers. Both `protocol.mjs` and the API validate it as untrusted: closed objects, bounded ascending arrays, integers inside the composition.

A span is still when less than 0.1% of the picture's cells change over at least a second. Grain and soft looping backgrounds are ignored by looking at local detail instead of raw colour. A cut needs at least 8% of the cells to change and three times the change around it. What counts as too still is the API's decision (`visual-motion-report.util.ts`).

Not caught: very heavy grain or detailed looping particles over frozen content, a one-frame flash between samples, and a small swap on an unchanged background. Requests for stills only skip the pass and report nothing.

`motion-analysis.browser.test.mjs` proves this on real renders of the pieces in `motion-fixtures.mjs`. It needs the same browser variable as the evidence test below and takes several minutes.

## Render evidence

Every export carries `evidence` per output: what Chromium really rendered, read through the DevTools protocol (the font engine and layout tree), never through page JavaScript. At the screenshot of an inspected frame the runner records each visible text layer (text, bounds, computed style, and `CSS.getPlatformFontsForNode`, which names the fonts that drew the glyphs, including fallbacks), `@font-face` loads (`CSS.fontsUpdated`, tied to the staged asset by id and sha256), and placed images and videos. A staged asset is reported only when Chromium actually fetched it from the page's own origin (`Network` responses), never from a URL's shape; an `OffthreadVideo` frame is a `blob:` URL the DOM cannot tie to a file, so it is placed but unresolved. The page is frozen (page scripts disabled, CSS animations stopped) from the observation through the screenshot, so a composition cannot show the observer one DOM and the exported pixels another; if it cannot be frozen, nothing is observed. A still inspects its frame; a video inspects its first, middle and last frames. Previews carry none.

Brand fonts are staged beside the media. The API reads the font files the approved Brand OS revision owns (a typography rule with `availability: owned_asset`), checks each against the approved hash, size and format, and sends them as `font/woff2|woff|ttf|otf` assets with the `faces` (family, weight, style) to declare. The renderer writes the `@font-face` rules itself (`brand-fonts.mjs`) and holds the frame until Chromium has loaded every face, so a composition just names the family. The face points at the staged file on the page's own origin, which is what lets the evidence credit it to the asset id and hash. At most 8 fonts and 12 media assets are staged.

The API binds these observations to the sha256 of the exact exported bytes and stores the manifest with the output (`BrandRenderEvidenceManifestV1`). A renderer failure to observe yields no evidence, never a guess. `render-evidence.browser.test.mjs` runs the real renderer against a host Chromium:

```sh
cd scripts/visual-code && bun install --frozen-lockfile
VISUAL_CODE_EVIDENCE_BROWSER=/path/to/chrome node --test render-evidence.browser.test.mjs motion-analysis.browser.test.mjs
```

`isolation-acceptance.mjs` asserts the same cases inside the runsc image, where the installed DejaVu fonts are the fallback.
