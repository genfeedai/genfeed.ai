# ── Outside uptime checks ────────────────────────────────────────────
# Route 53 checkers in eight AWS regions, two per region, request each public
# address every 30 seconds. See uptime.md.
locals {
  uptime_targets = {
    website = { host = var.domain, path = "/" }
    app     = { host = "app.${var.domain}", path = "/login" }
    api     = { host = "api.${var.domain}", path = "/v1/health/dependencies" }
    mcp     = { host = "mcp.${var.domain}", path = "/v1/health" }
  }

  enabled_uptime_targets = {
    for name, target in local.uptime_targets : name => target
    if var.uptime_alarm_topic_arn != ""
  }
}

resource "aws_route53_health_check" "uptime" {
  for_each = local.enabled_uptime_targets

  type              = "HTTPS"
  fqdn              = each.value.host
  port              = 443
  resource_path     = each.value.path
  enable_sni        = true
  request_interval  = 30
  failure_threshold = 3

  tags = { Name = "${local.name_prefix}-uptime-${each.key}" }
}

# Two checkers per region, so below 85% healthy means at least three failing and
# therefore more than one region. One region's network blip stays quiet.
resource "aws_cloudwatch_metric_alarm" "uptime" {
  provider = aws.us_east_1
  for_each = local.enabled_uptime_targets

  alarm_name          = "${local.name_prefix}-uptime-${each.key}"
  alarm_description   = "https://${each.value.host}${each.value.path} is failing from more than one region."
  namespace           = "AWS/Route53"
  metric_name         = "HealthCheckPercentageHealthy"
  dimensions          = { HealthCheckId = aws_route53_health_check.uptime[each.key].id }
  statistic           = "Average"
  period              = 60
  evaluation_periods  = 5
  threshold           = 85
  comparison_operator = "LessThanThreshold"
  # A new health check has no data for its first minutes; counting that as down
  # would alert on every address the moment it is created.
  treat_missing_data = "missing"
  alarm_actions      = [var.uptime_alarm_topic_arn]
  ok_actions         = [var.uptime_alarm_topic_arn]
}
