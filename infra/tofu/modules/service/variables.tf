variable "name" { type = string }
variable "name_prefix" { type = string }
variable "cluster_id" { type = string }
variable "capacity_provider" { type = string }
variable "image" { type = string }
variable "command" { type = list(string) }
variable "cpu" { type = number }
variable "memory" { type = number }
variable "cpu_architecture" {
  type    = string
  default = "ARM64"
}
variable "port" { type = number }
variable "region" { type = string }
variable "execution_role_arn" { type = string }
variable "task_role_arn" { type = string }
variable "subnets" { type = list(string) }
variable "security_group_ids" { type = list(string) }
variable "namespace_id" { type = string }

variable "secrets" {
  type    = list(object({ name = string, valueFrom = string }))
  default = []
}
variable "environment" {
  type    = list(object({ name = string, value = string }))
  default = []
}

variable "desired_count" {
  type    = number
  default = 1
}
variable "register_alb" {
  type    = bool
  default = false
}
variable "target_group_arn" {
  type    = string
  default = ""
}
variable "health_grace" {
  type    = number
  default = 0
}
variable "health_path" {
  type    = string
  default = "/v1/health"
}
variable "min_healthy" {
  type    = number
  default = 100
}
variable "max_percent" {
  type    = number
  default = 200
}
# 30 days keeps request evidence long enough to investigate a report. The
# wide-event sampler keeps ordinary successes at 5%, which holds the storage
# cost of the longer window down.
variable "log_retention_days" {
  type    = number
  default = 30
}
# ECS container stopTimeout in seconds. AWS default (and this module default)
# is 30. Range is 2–120. Long-running BullMQ services (files, workers) pass 120
# so SIGTERM drain can finish before Fargate SIGKILLs the task.
variable "stop_timeout" {
  type    = number
  default = 30
}

# Optional Fargate ephemeral storage override in GiB (21–200). Null keeps the
# platform default of 20 GiB.
variable "ephemeral_storage_gib" {
  type    = number
  default = null
}
