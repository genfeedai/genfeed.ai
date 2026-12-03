# Managed redis, off the app instances (state must not live on ephemeral tasks).
# Single t4g.micro node (~$12/mo). SG-restricted to ECS only. Production tasks
# connect with TLS and AUTH; the auth token is stored as an SSM SecureString and
# injected into ECS task definitions as REDIS_PASSWORD.

# Live endpoint without a graph edge onto the managed resource. Task
# definitions interpolate this so OpenTofu `-target` on one-off task defs
# cannot also apply Redis AUTH (1.12 forbids mixing `-target` and `-exclude`).
# The cluster already exists; AUTH is applied later, after ECS injects
# REDIS_PASSWORD.
data "aws_elasticache_replication_group" "current" {
  replication_group_id = "${local.name_prefix}-redis"
}

resource "aws_elasticache_subnet_group" "redis" {
  name       = "${local.name_prefix}-redis"
  subnet_ids = local.private_subnet_ids
}

resource "random_password" "redis_auth_token" {
  length  = 64
  special = false
}

resource "aws_ssm_parameter" "redis_password" {
  name        = "${var.ssm_path}/REDIS_PASSWORD"
  description = "Production ElastiCache Redis AUTH token."
  type        = "SecureString"
  value       = random_password.redis_auth_token.result
}

# BullMQ keeps waiting jobs in hashes with no TTL. `volatile-lru` evicts only
# TTL-bearing keys and returns write errors when none are evictable. Production
# runs `noeviction`, which returns write errors at the memory limit without
# evicting keys. This group is declared here because a console-only setting is
# lost the moment the group is recreated.
resource "aws_elasticache_parameter_group" "redis" {
  name        = "${local.name_prefix}-redis7"
  family      = "redis7"
  description = "Genfeed production: noeviction for BullMQ job durability"

  parameter {
    name  = "maxmemory-policy"
    value = "noeviction"
  }
}

resource "aws_elasticache_replication_group" "redis" {
  replication_group_id       = "${local.name_prefix}-redis"
  description                = "genfeed production redis"
  engine                     = "redis"
  engine_version             = "7.1"
  node_type                  = "cache.t4g.micro"
  num_cache_clusters         = 1
  port                       = 6379
  parameter_group_name       = aws_elasticache_parameter_group.redis.name
  subnet_group_name          = aws_elasticache_subnet_group.redis.name
  security_group_ids         = [aws_security_group.cache.id]
  automatic_failover_enabled = false
  # A single node with no snapshot lost every queued job when it was replaced.
  # Redis stays a retry and rate-limit layer (the database is the source of
  # truth), but a daily snapshot lets the node come back with its queues. The
  # window is the one AWS had already assigned, so applying this changes no
  # maintenance or backup timing; it is an in-place change with no downtime.
  snapshot_retention_limit   = 7
  snapshot_window            = "06:00-07:00"
  at_rest_encryption_enabled = true
  transit_encryption_enabled = true
  # Reject plaintext Redis. Clients already use rediss:// + REDIS_TLS=true;
  # "required" is the approved transport and is a prerequisite for AUTH.
  # The deploy workflow applies this resource only after ECS tasks inject
  # REDIS_PASSWORD, so in-flight unauthenticated clients are not locked out.
  transit_encryption_mode    = "required"
  auth_token                 = random_password.redis_auth_token.result
  auth_token_update_strategy = var.redis_auth_token_update_strategy
  apply_immediately          = true
}
