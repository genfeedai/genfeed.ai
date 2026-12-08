# ── Security logging ─────────────────────────────────────────────────
# Keeps request evidence long enough to investigate and raises an alarm on
# bursts of rejected requests. Built only from services the stack already pays
# for (S3, CloudWatch Logs, CloudWatch alarms): no WAF, GuardDuty or flow logs.

# ALB access logs: one object per few minutes per node, expired after 30 days.
data "aws_elb_service_account" "main" {}

resource "aws_s3_bucket" "alb_logs" {
  bucket = "${local.name_prefix}-alb-logs-${data.aws_caller_identity.current.account_id}"
}

resource "aws_s3_bucket_public_access_block" "alb_logs" {
  bucket                  = aws_s3_bucket.alb_logs.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "alb_logs" {
  bucket = aws_s3_bucket.alb_logs.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "alb_logs" {
  bucket = aws_s3_bucket.alb_logs.id

  rule {
    id     = "expire-access-logs"
    status = "Enabled"
    filter {}
    expiration {
      days = var.alb_log_retention_days
    }
    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }
}

data "aws_iam_policy_document" "alb_logs" {
  statement {
    sid       = "AlbWritesAccessLogs"
    effect    = "Allow"
    actions   = ["s3:PutObject"]
    resources = ["${aws_s3_bucket.alb_logs.arn}/alb/AWSLogs/${data.aws_caller_identity.current.account_id}/*"]
    principals {
      type        = "AWS"
      identifiers = [data.aws_elb_service_account.main.arn]
    }
  }
  statement {
    sid       = "DenyInsecureTransport"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.alb_logs.arn, "${aws_s3_bucket.alb_logs.arn}/*"]
    principals {
      type        = "*"
      identifiers = ["*"]
    }
    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "alb_logs" {
  bucket     = aws_s3_bucket.alb_logs.id
  policy     = data.aws_iam_policy_document.alb_logs.json
  depends_on = [aws_s3_bucket_public_access_block.alb_logs]
}

# ── Alarms on rejected requests ──────────────────────────────────────
# The api, mcp and files request events carry `status_code` and `security_event`
# (packages/libs/logger/wide-event). Filters on the three public services write
# into one metric per signal, so each alarm sees all of them. Each process caps
# the security events it writes, so a counted burst is a lower bound.
locals {
  security_log_services = toset(["api", "mcp", "files"])

  security_signals = {
    SecurityAuthFailures = {
      pattern   = "{ $.status_code = 401 }"
      threshold = var.security_alarm_401_threshold
      detail    = "401 responses"
    }
    SecurityAccessDenied = {
      pattern   = "{ $.status_code = 403 }"
      threshold = var.security_alarm_403_threshold
      detail    = "403 responses"
    }
    SecurityRateLimited = {
      pattern   = "{ $.status_code = 429 }"
      threshold = var.security_alarm_429_threshold
      detail    = "429 responses"
    }
    SecurityEvents = {
      pattern   = "{ $.security_event = * }"
      threshold = var.security_alarm_event_threshold
      detail    = "security_event log lines"
    }
  }

  security_metric_filters = {
    for pair in setproduct(keys(local.security_signals), local.security_log_services) :
    "${pair[0]}-${pair[1]}" => { signal = pair[0], service = pair[1] }
  }
}

resource "aws_cloudwatch_log_metric_filter" "security" {
  for_each = local.security_metric_filters

  name           = "${local.name_prefix}-${each.value.signal}-${each.value.service}"
  log_group_name = module.service[each.value.service].log_group
  pattern        = local.security_signals[each.value.signal].pattern

  metric_transformation {
    name      = each.value.signal
    namespace = "${var.project}/Security"
    value     = "1"
  }
}

resource "aws_cloudwatch_metric_alarm" "security" {
  for_each = local.security_signals

  alarm_name          = "${local.name_prefix}-${each.key}"
  alarm_description   = "Burst of ${each.value.detail} across api, mcp and files. Query the request log for security_event and client_ip."
  namespace           = "${var.project}/Security"
  metric_name         = each.key
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = each.value.threshold
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = var.alarm_topic_arn == "" ? [] : [var.alarm_topic_arn]
  ok_actions          = var.alarm_topic_arn == "" ? [] : [var.alarm_topic_arn]

  depends_on = [aws_cloudwatch_log_metric_filter.security]
}
