locals {
  name_prefix = "${var.project}-${var.environment}"
  fqdn        = "${var.api_subdomain}.${var.domain}"

  # Unset GitHub variables arrive as "", which IAM rejects as a boundary.
  permissions_boundary_arn = var.permissions_boundary_arn == "" ? null : var.permissions_boundary_arn

  public_backend_service_names = ["mcp", "notifications"]
  public_service_hostnames = merge(
    { api = local.fqdn },
    { for name in local.public_backend_service_names : name => "${name}.${var.domain}" },
  )
  public_target_group_prefixes = {
    mcp           = "gpmcp"
    notifications = "gpntf"
  }
  public_listener_priorities = {
    mcp           = 20
    notifications = 30
  }
  # Must stay below every public_listener_priorities entry (and the separately
  # managed console-api rule) so the block is evaluated before any host rule.
  internal_api_block_priority = 10

  vpc_id             = var.vpc_id
  public_subnet_ids  = var.public_subnet_ids                # ALB (internet-facing)
  private_subnet_ids = [for s in aws_subnet.private : s.id] # ECS tasks/instances + cache (NAT egress)

  image = "${aws_ecr_repository.server.repository_url}@${var.image_digest}"

  # SSM params under ssm_path injected as task secrets: env var name = last path
  # segment (e.g. /genfeed/production/DATABASE_URL -> DATABASE_URL).
  # ECS forbids a `secrets` entry sharing a name with an `environment` entry, so
  # any SSM param we also set as a container env var (the Cloud Map inter-service
  # URLs, REDIS_URL, REDIS_TLS, NODE_ENV, VERSION, PORT, SERVICE_NAME) must be
  # filtered out of the injected secrets — the env value wins. REDIS_PASSWORD is
  # injected below from the Terraform-managed SecureString so stale/manual params
  # cannot create duplicate ECS secret names.
  reserved_env_names = toset(concat(
    [for e in local.internal_env : e.name],
    ["PORT", "SERVICE_NAME", "REDIS_PASSWORD"],
  ))
  ignored_ssm_secret_names = var.ignored_ssm_secret_names

  # Per-caller keys for /v1/internal/*. They are kept out of the recursive SSM
  # injection above so that each service receives only its own key (the api
  # receives all of them, because it verifies every caller). A key that has no
  # SSM parameter yet is simply not injected; the caller then falls back to the
  # shared GENFEEDAI_API_KEY, so applying this before the parameters exist
  # cannot point a task at a missing secret.
  internal_caller_key_secret_names = {
    files         = "GENFEEDAI_API_KEY_FILES"
    notifications = "GENFEEDAI_API_KEY_NOTIFICATIONS"
  }
  # The Discord, Slack and Telegram bots are not deployed on the hosted stack.
  # Their keys stay out of the recursive SSM injection so no task receives them
  # while the bots are parked; the API then reads its shared key for those callers.
  undeployed_caller_key_secret_names = [
    "GENFEEDAI_API_KEY_DISCORD",
    "GENFEEDAI_API_KEY_SLACK",
    "GENFEEDAI_API_KEY_TELEGRAM",
  ]
  excluded_ssm_secret_names = setunion(
    local.reserved_env_names,
    local.ignored_ssm_secret_names,
    toset(values(local.internal_caller_key_secret_names)),
    toset(local.undeployed_caller_key_secret_names),
  )
  internal_caller_task_secrets = {
    for caller, secret_name in local.internal_caller_key_secret_names : caller => [
      for i, name in data.aws_ssm_parameters_by_path.prod.names : {
        name      = secret_name
        valueFrom = data.aws_ssm_parameters_by_path.prod.arns[i]
      } if element(reverse(split("/", name)), 0) == secret_name
    ]
  }
  # service name => the caller keys injected into it: all of them for the api,
  # only its own for a caller, none for every other service. The render service
  # is the files app, so it calls the api as files.
  service_internal_caller_secrets = {
    for service in keys(local.services) : service => flatten([
      for caller, entries in local.internal_caller_task_secrets : entries
      if service == "api" || caller == trimsuffix(service, "-render")
    ])
  }
  task_secrets = [
    for i, name in data.aws_ssm_parameters_by_path.prod.names : {
      name      = element(reverse(split("/", name)), 0)
      valueFrom = data.aws_ssm_parameters_by_path.prod.arns[i]
    } if !contains(local.excluded_ssm_secret_names, element(reverse(split("/", name)), 0))
  ]
  # AUTH is required: inject the Terraform-managed SecureString so every Redis
  # client presents a password. REDIS_PASSWORD stays in reserved_env_names so
  # a stale/manual SSM param cannot create a duplicate ECS secret name.
  redis_task_secrets = [{
    name      = "REDIS_PASSWORD"
    valueFrom = aws_ssm_parameter.redis_password.arn
  }]
  service_task_secrets = concat(local.task_secrets, local.redis_task_secrets)

  # Env var name = last path segment, e.g. <path>/HARNESS_SEED_GENFEED_BRAND.
  harness_seed_task_secrets = var.harness_seed_ssm_path == "" ? [] : [
    for i, name in data.aws_ssm_parameters_by_path.harness_seeds[0].names : {
      name      = element(reverse(split("/", name)), 0)
      valueFrom = data.aws_ssm_parameters_by_path.harness_seeds[0].arns[i]
    } if startswith(element(reverse(split("/", name)), 0), "HARNESS_SEED_")
  ]

  # Internet-facing ALB services must not receive the recursive production SSM
  # set (DATABASE_URL, TOKEN_ENCRYPTION_KEY, Stripe, AWS keys, …). Allowlists
  # follow each service's config schema; REDIS_PASSWORD is appended separately.
  public_backend_forbidden_secret_names = toset([
    "DATABASE_URL",
    "DIRECT_URL",
    "TOKEN_ENCRYPTION_KEY",
    "BETTER_AUTH_SECRET",
    "BETTER_AUTH_API_KEY",
    "AWS_ACCESS_KEY_ID",
    "AWS_SECRET_ACCESS_KEY",
    "STRIPE_SECRET_KEY",
    "STRIPE_WEBHOOK_SIGNING_SECRET",
    "STRIPE_PUBLISHABLE_KEY",
  ])
  public_backend_secret_allowlist = {
    mcp = toset([
      "CHROME_EXTENSION_ID",
      "GENFEEDAI_API_KEY",
      "OPENAI_APPS_CHALLENGE_TOKEN",
      "POSTHOG_HOST",
      "POSTHOG_PROJECT_API_KEY",
      "SENTRY_AUTH_TOKEN",
      "SENTRY_DSN",
      "SENTRY_ENABLED",
      "SENTRY_ENVIRONMENT",
      "VERCEL_WEBHOOK_SECRET",
    ])
    # BETTER_AUTH_URL is plaintext in local.internal_env (public issuer URL).
    # Do not add it here: ECS forbids the same name in environment and secrets.
    notifications = toset([
      "API_SECRET_KEY",
      "CHROME_EXTENSION_ID",
      "DISCORD_BOT_TOKEN",
      "DISCORD_CLIENT_ID",
      "GENFEEDAI_API_KEY",
      "RESEND_API_KEY",
      "SENTRY_AUTH_TOKEN",
      "SENTRY_DSN",
      "SENTRY_ENABLED",
      "SENTRY_ENVIRONMENT",
      "SLACK_NOTIFICATION_BOT_TOKEN",
      "TELEGRAM_BOT_TOKEN",
      "TELEGRAM_BOT_USERNAME",
      "TWITCH_CLIENT_ID",
      "VERCEL_WEBHOOK_SECRET",
    ])
  }
  public_backend_task_secrets = {
    for name in local.public_backend_service_names : name => concat(
      [
        for secret in local.task_secrets : secret
        if contains(local.public_backend_secret_allowlist[name], secret.name)
      ],
      local.redis_task_secrets,
    )
  }

  # ── Service catalogue ─────────────────────────────────────────────────
  # Fargate launch type: cpu/mem MUST be valid Fargate task pairs (256→512-2048,
  # 512→1024-4096, 1024→2048-8192, 2048→4096-16384, 4096→8192-30720). Each task
  # gets its own ENI from the private subnets (NAT egress) — no per-instance ENI cap. Every service registers in
  # Cloud Map for internal DNS; api/mcp/notifications are also behind the public
  # ALB. (Tune api/workers cpu up if boot/throughput needs it — these are lean
  # starting points.)
  # Core set (api + its boot-required deps files/mcp/notifications, + workers)
  # runs at 1. Background/stateless services run on FARGATE_SPOT (~65-70% lower
  # compute cost; workers/files have 120s SIGTERM drain matching the 120s Spot
  # interruption notice). Primary public entrypoints (api, mcp) stay on FARGATE
  # On-Demand. `files` stays at 512 CPU / 2048 MB (still FARGATE_SPOT + ARM64)
  # because WatermarkExportService (512 MB / 2560x1440 libx264, #8001) and
  # Remotion headless Chromium OOM-kill under 1024 MB. The Discord, Slack and
  # Telegram bots are not deployed here; their code stays in the repository and
  # runs from source or the development compose.
  services = merge({
    api           = { filter = "@genfeedai/api", port = 3010, cpu = 1024, mem = 3072, capacity_provider = "FARGATE", alb = true, health_grace = 600, desired = 1 }
    workers       = { filter = "@genfeedai/workers", port = 3013, cpu = 512, mem = 2048, capacity_provider = "FARGATE_SPOT", alb = false, health_grace = 600, desired = 1 }
    files         = { filter = "@genfeedai/files", port = 3012, cpu = 512, mem = 2048, capacity_provider = "FARGATE_SPOT", alb = false, health_grace = 60, desired = 1 }
    mcp           = { filter = "@genfeedai/mcp", port = 3014, cpu = 256, mem = 512, capacity_provider = "FARGATE", alb = true, health_grace = 60, desired = 1 }
    notifications = { filter = "@genfeedai/notifications", port = 3011, cpu = 256, mem = 512, capacity_provider = "FARGATE_SPOT", alb = true, health_grace = 60, desired = 1 }
    }, {
    for name, service in {
      # Editor exports only, started by the render backlog and stopped when it
      # is empty (editor-render.tf). On demand: a Spot reclaim restarts a render
      # from its first frame. One tab per vCPU, and 8 GB holds four 1080p tabs.
      "files-render" = { filter = "@genfeedai/files", port = 3012, cpu = 4096, mem = 8192, capacity_provider = "FARGATE", alb = false, health_grace = 60, desired = 0 }
    } : name => service if var.editor_render_service_enabled
  })

  # The files image drains every queue unless a script narrows it. The split
  # exists only while the render service does, so exports always have a consumer.
  service_start_scripts = var.editor_render_service_enabled ? {
    "files"        = "start:prod:media-jobs"
    "files-render" = "start:prod:editor-render"
  } : {}

  # Brief one-off deploy/seed tasks (reference-data-sync, articles-seed) keep
  # 2 vCPU / 4 GB so large Node heaps never OOM after api is right-sized.
  one_off_heavy_cpu = 2048
  one_off_heavy_mem = 4096
}

check "public_backend_secret_allowlists" {
  assert {
    condition = alltrue([
      for name in local.public_backend_service_names :
      contains(keys(local.public_backend_secret_allowlist), name) &&
      length(setintersection(
        local.public_backend_forbidden_secret_names,
        local.public_backend_secret_allowlist[name],
      )) == 0
    ])
    error_message = "Public backend secret allowlists must exist for every public ALB service and must not include DATABASE_URL-class secrets."
  }
}
