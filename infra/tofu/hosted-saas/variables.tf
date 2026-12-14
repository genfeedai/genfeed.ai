variable "region" {
  type        = string
  description = "AWS region for the hosted SaaS stack. Supplied by CI (no account default)."
}

variable "project" {
  type        = string
  description = "Short name used in resource prefixes and the ECR repository (PROJECT/server)."
}

variable "environment" {
  type    = string
  default = "production"
}

# ── Network (existing VPC in the caller's account) ───────────────────
variable "vpc_id" {
  type        = string
  description = "Existing VPC to attach the ALB, NAT, and private subnets to."
}

variable "public_subnet_ids" {
  type        = list(string)
  description = "Existing public subnets (IGW route) for the internet-facing ALB and NAT."
}

variable "nat_public_subnet_id" {
  type        = string
  description = "Public subnet that hosts the NAT gateway."
}

# New private subnets created by this stack for ECS tasks/instances + cache
# (existing private subnets are 1b-only; we need 2 AZs). CIDRs are free space in
# the VPC (10.0.11/12 .0/24).
variable "private_subnet_cidrs" {
  type = map(string)
  default = {
    "us-west-1b" = "10.0.11.0/24"
    "us-west-1c" = "10.0.12.0/24"
  }
}

# ── DNS / TLS ────────────────────────────────────────────────────────
variable "domain" {
  type        = string
  description = "Apex domain for public service hostnames (api/mcp/notifications.<domain>)."
}

variable "api_subdomain" {
  type    = string
  default = "api"
}

variable "route53_zone_id" {
  type        = string
  default     = ""
  description = "Route53 hosted zone id. Empty = look up the zone named var.domain."
}

# DNS cutover gate. FALSE (default): build everything EXCEPT public service
# A-records, so the first apply never repoints live traffic at an empty ALB.
# Push the image, get services healthy, smoke-test the ALB DNS, THEN apply with
# enable_dns_cutover=true to flip api/mcp/notifications hostnames onto the ALB.
#
# ⚠ CI passes -var="enable_dns_cutover=true". The `false` default is a first-run
# safety only — a bare local apply inherits it and would DESTROY the live
# api/mcp/notifications A-records. See the header warning in providers.tf.
variable "enable_dns_cutover" {
  type    = bool
  default = false
}

variable "redis_auth_token_update_strategy" {
  type        = string
  default     = "SET"
  description = "ElastiCache AUTH token strategy. SET replaces an existing token. ROTATE is required to add the first token on a cluster that has never had AUTH."

  validation {
    condition     = contains(["SET", "ROTATE"], var.redis_auth_token_update_strategy)
    error_message = "redis_auth_token_update_strategy must be SET or ROTATE."
  }
}

# ── Secrets ──────────────────────────────────────────────────────────
variable "ssm_path" {
  type        = string
  description = "SSM path whose params are injected as task secrets (one env var per param)."
}

variable "rds_instance_id" {
  type        = string
  description = "Existing RDS instance identifier to snapshot before migrations."
}

variable "owner_email" {
  type        = string
  description = "Platform owner email passed to the articles-seed one-off task."
}

variable "organization_label" {
  type        = string
  description = "Organization label passed to the articles-seed one-off task."
}

variable "articles_brand_slug" {
  type        = string
  default     = "genfeedai"
  description = "Review brand slug passed to the articles-seed one-off task. The seed refuses a production run without one."
}

variable "harness_seed_ssm_path" {
  type        = string
  default     = ""
  description = <<-EOT
    SSM path holding private brand harness seeds (one SecureString per seed,
    named HARNESS_SEED_<ID>). Injected only into the harness-profile-seed
    one-off task. Must sit outside ssm_path, which every service receives.
    Empty disables the task.
  EOT

  validation {
    condition     = var.harness_seed_ssm_path == "" || !startswith(var.harness_seed_ssm_path, "${var.ssm_path}/")
    error_message = "harness_seed_ssm_path must not be under ssm_path; every service would receive the seeds."
  }
}

variable "cdn_bucket" {
  type        = string
  description = "S3 bucket name the task role may read/write for published media."
}

variable "image_digest" {
  description = "Verified ECR manifest digest required for every infrastructure plan and apply."
  type        = string
  validation {
    condition     = can(regex("^sha256:[0-9a-f]{64}$", var.image_digest))
    error_message = "image_digest must be an immutable SHA-256 digest."
  }
}

variable "cpu_architecture" {
  description = "Fargate CPU architecture matching the deployed image manifest (ARM64 for Graviton builds, X86_64 for legacy rollback images)."
  type        = string
  default     = "ARM64"
  validation {
    condition     = contains(["ARM64", "X86_64"], var.cpu_architecture)
    error_message = "cpu_architecture must be ARM64 or X86_64."
  }
}

variable "ignored_ssm_secret_names" {
  description = "Retired or operator-only SSM names excluded from task secrets. Empty excludes nothing beyond the reserved environment names."
  type        = set(string)
  default     = []
}

variable "permissions_boundary_arn" {
  description = "IAM policy ARN set as the permissions boundary on every role this stack creates. Empty leaves the roles without a boundary."
  type        = string
  default     = ""
  validation {
    condition     = var.permissions_boundary_arn == "" || can(regex("^arn:aws[a-z-]*:iam::[0-9]{12}:policy/.+$", var.permissions_boundary_arn))
    error_message = "permissions_boundary_arn must be an IAM policy ARN or empty."
  }
}

# ── Security logging ─────────────────────────────────────────────────
variable "alb_log_retention_days" {
  type        = number
  default     = 30
  description = "Days the ALB access logs stay in S3 before the lifecycle rule expires them."
}

variable "alarm_topic_arn" {
  type        = string
  default     = ""
  description = "SNS topic of the existing alerts channel. Empty creates the security alarms without a notification."
}

variable "security_alarm_401_threshold" {
  type        = number
  default     = 50
  description = "401 responses in five minutes that raise the alarm."
}

variable "security_alarm_403_threshold" {
  type        = number
  default     = 50
  description = "403 responses in five minutes that raise the alarm."
}

variable "security_alarm_429_threshold" {
  type        = number
  default     = 100
  description = "429 responses in five minutes that raise the alarm."
}

variable "security_alarm_event_threshold" {
  type        = number
  default     = 100
  description = "security_event log lines in five minutes that raise the alarm."
}

variable "editor_render_service_enabled" {
  type        = bool
  default     = false
  description = "Run editor exports on their own 4 vCPU service that scales to zero. While false, the files service renders them."
}
