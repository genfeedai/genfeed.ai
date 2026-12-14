# Media pipeline & hosted scaling watchpoints

Portable engineering reference for the hosted `files` media pipeline and the
scaling limits that are intentionally left lean at early volume. Revisit each
watchpoint when its trigger is observed in metrics or product requirements.

> Deployment credentials, AWS account/resource identifiers, and private operator
> configuration intentionally stay outside this public repository.

## 1. Current `files` sizing and video export limits

| Setting | Current value | Source |
| --- | --- | --- |
| `files` ECS task | `512 CPU / 2048 MB`, `FARGATE_SPOT`, `ARM64` | `infra/tofu/hosted-saas/locals.tf` |
| Watermark source size cap | `MAX_VIDEO_BYTES = 512 MB` (`MAX_DOWNLOAD_BYTES = 1 GB` images) | `apps/server/files/src/services/watermark-export/watermark-export.service.ts` |
| Watermark resolution cap | `MAX_VIDEO_PIXELS = 2560 × 1440` (4K rejected) | `apps/server/files/src/services/watermark-export/watermark-export.service.ts` |
| Watermark concurrency cap | `activeRenders <= 2` (returns `429` above cap) | `apps/server/files/src/services/watermark-export/watermark-export.service.ts` |
| `files-render` ECS task | `4096 CPU / 8192 MB`, on-demand `FARGATE`, `ARM64`, 0 to 1 task, started by the editor render backlog | `infra/tofu/hosted-saas/editor-render.tf` |
| Remotion renderer | One Chromium tab per CPU as far as memory allows, at most 8: 1 on `files`, 4 on `files-render` (1080p) | `apps/server/files/src/services/remotion/render-parallelism.util.ts` |
| FFmpeg task queue | `concurrency: 4` | `apps/server/files/src/processors/task.processor.ts` |
| Fargate ephemeral storage (`files`) | `30 GiB` (override over 20 GiB default; shared with container layers + `public/tmp`) | `infra/tofu/hosted-saas/services.tf` |
| ECS Application Auto Scaling | `min = 1, max = 3` (CPU 70% / Memory 75%) on `api`, `workers`, `files`; `desired_count` ignored by OpenTofu | AWS Application Auto Scaling + `infra/tofu/modules/service/main.tf` |

**Invariant:** Keep `files` task memory at **≥ 2048 MB** whenever
`MAX_VIDEO_BYTES >= 512 MB` or Remotion `chrome-headless-shell` runs in-process.
Lower memory (`1024 MB`) causes silent `SIGKILL` OOM kills during `libx264`
encoding and Chromium compositing (enforced by
`scripts/deploy/hosted-saas/deploy-workflow-contract.test.ts`).

### Is `MAX_VIDEO_BYTES = 512 MB` enough?

| Workload | Typical file size | Verdict under 512 MB / 1440p |
| --- | --- | --- |
| AI-generated clips (5–15 s, 720p–1080p) | 3–25 MB | **Plenty** (20–150× headroom) |
| Short-form social (Reels / TikTok / Shorts, 15–60 s, 1080p) | 15–110 MB | **Enough** |
| Standard edited video (1080p H.264 @ 10–15 Mbps) | ~75–115 MB/min | **Up to ~4.5–7 min** |
| Long-form YouTube (10–30+ min @ 1080p) | 800 MB–3 GB | **Not enough** |
| Raw camera / 4K60 footage (iPhone HEVC/ProRes, 4K) | 350–450+ MB/min | **Not enough** (and rejected by `2560 × 1440` cap) |

## 2. Scale watchpoints (fine today, revisit as volume grows)

### A. Synchronous watermark export vs. ALB idle timeout and 0.5 vCPU encode speed
- **Current behavior:** `POST /v1/files/watermark-export` runs synchronously over
  HTTP (`api` → `files`), while the public ALB idle timeout is `60s`.
- **Why it matters:** On `512 CPU` (0.5 vCPU), `libx264 -preset veryfast` encodes
  1080p/1440p at roughly 0.5–1.5× realtime. Short AI/social clips finish well
  within 60s, but multi-minute sources approaching 512 MB can exceed the HTTP
  timeout even if memory is sufficient. `renderVideo` also re-encodes audio with
  `-c:a aac` and does not cap `-threads`.
- **Trigger:** 504 gateway timeouts or p95 latency spikes on watermark export, or
  product requirement to watermark >60–90 s / 4K videos.
- **Next step:** Move video watermark export to an async BullMQ job with
  cached-result polling/SSE, pass `-threads 2` to `ffmpeg` (preventing host-core
  thread over-allocation on Fargate), copy compatible AAC audio streams
  (`-c:a copy` when input audio is already AAC), and raise `files` to
  `1024 CPU / 4096 MB` (still `FARGATE_SPOT` + `ARM64`) if enabling 4K or >512 MB
  sources.

### B. Fargate ephemeral disk (`30 GiB` on `files`)
- **Current behavior:** `files` overrides Fargate's 20 GiB default to `30 GiB`
  and writes temporary inputs/outputs under `FILES_TMP_ROOT` (`public/tmp`).
- **Why it matters:** Concurrent `task.processor` jobs (`concurrency: 4`),
  watermark renders (`activeRenders <= 2`, up to 1 GB downloads), and Remotion
  renders share that 30 GiB budget alongside unpacked container layers. Any task
  killed mid-job (`SIGKILL` / Spot reclaim) leaves temp files until the task
  replaces.
- **Trigger:** `ENOSPC` errors in `files` logs or regular concurrent >250 MB
  video jobs.
- **Next step:** Raise `ephemeral_storage_gib` on `files` to `50–80 GiB` and
  prune stale `public/tmp` directories older than 1 hour on startup/interval.

### C. `files` Spot interruption window (`min = 1, max = 3` autoscaling)
- **Current behavior:** `api`, `workers`, and `files` autoscale `1..3` on
  70% CPU / 75% memory (`desired_count` preserved across deploys via
  `ignore_changes`), while `files` runs on `FARGATE_SPOT` with a 120s `SIGTERM`
  drain matching AWS's 2-minute Spot interruption notice.
- **Why it matters:** Short FFmpeg tasks finish cleanly during drain, but a
  Remotion render taking >2 minutes is interrupted and retried from scratch if
  Spot reclaims the task.
- **Trigger:** Interrupted long renders affecting paid users, or sustained queue
  wait time (`OldestWaitingAgeSeconds`) during peak hours.
- **Next step:** Editor exports already run on `files-render`, an on-demand task
  that starts within a few minutes of the first queued export and stops after ten
  idle minutes. Its start policy sets the task count to exactly `1`
  (`ExactCapacity` in `infra/tofu/hosted-saas/editor-render.tf`), so raising
  `max_capacity` alone adds no tasks. If exports queue behind each other, raise
  the start policy's `capacity` with `max_capacity`, or step it on the backlog
  size, and keep the stop policy's `capacity` at `0` so an idle service still
  costs nothing. For the other media jobs, raise autoscaling `max` beyond `3` or
  add queue-depth scaling on `OldestWaitingAgeSeconds`.

### D. Backend-proxied multipart uploads vs. presigned S3 URLs
- **Current behavior:** Direct presigned S3 URLs are implemented in
  `apps/server/files/src/services/s3/s3.service.ts`, while some paths still proxy
  multipart uploads through `api` → `files`
  (`apps/server/api/src/services/files-microservice/client/files-client.service.ts`).
- **Why it matters:** Proxying large binary uploads buffers traffic through the
  ALB and two Node processes instead of streaming browser → S3.
- **Trigger:** Elevated `api` memory usage or ALB 5xx/timeouts during large user
  uploads.
- **Next step:** Ensure all user-facing video/image upload flows use presigned S3
  `PUT` / S3 multipart uploads directly from the client.

### E. Object storage lifecycle & CDN delivery tuning
- **Current behavior:** Media buckets enforce private access (CloudFront OAC)
  and encryption, but only short-lived evaluation frames have lifecycle expiry.
- **Trigger:** Media storage exceeding ~50–100 GB or international video egress
  becoming a top line item.
- **Next step:** Add S3 `AbortIncompleteMultipartUpload` (7 days) on all media
  buckets, expire noncurrent versions on versioned master buckets, evaluate S3
  Intelligent-Tiering for cold objects >128 KB, and keep CloudFront distributions
  on `http2and3` (QUIC/HTTP3) with read-only `GET, HEAD, OPTIONS` methods.

### F. Single-AZ infrastructure trade-offs (Postgres, Redis, NAT)
- **Current behavior:** Hosted SaaS intentionally runs single-AZ Postgres,
  single-node Redis, and a single-AZ `fck-nat` (`t4g.nano`) instance to keep
  baseline spend minimal.
- **Trigger:** SLA commitments requiring <60s automatic database/NAT failover, or
  aggregate DB connections across shared apps approaching the `db.t4g.small`
  connection cap (~180–200).
- **Next step:** Keep a `StatusCheckFailed` CloudWatch alarm on the NAT instance,
  monitor `DatabaseConnections` across all apps sharing the RDS instance, and
  enable RDS Multi-AZ + ElastiCache Multi-AZ failover when revenue/SLA warrants
  the steady-state cost.
