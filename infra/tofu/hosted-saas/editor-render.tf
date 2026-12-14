# ── Editor render service: zero to one task on demand ────────────────
# workers publishes how many editor renders are queued or running, once a minute
# (apps/server/workers/src/monitoring/editor-render-backlog.service.ts). One
# render or more starts the task; ten idle minutes stop it. A running render
# counts as backlog, and the worker holds ECS task scale-in protection for the
# whole render, so a stop decided on the last idle sample cannot land on a job
# that started after it. Once the render ends, protection is released and the
# idle task goes to zero.
locals {
  editor_render_scaling = {
    start = { capacity = 1, comparison = "GreaterThanOrEqualToThreshold", periods = 1 }
    stop  = { capacity = 0, comparison = "LessThanThreshold", periods = 10 }
  }
}

resource "aws_appautoscaling_target" "editor_render" {
  service_namespace  = "ecs"
  scalable_dimension = "ecs:service:DesiredCount"
  resource_id        = "service/${aws_ecs_cluster.main.name}/${module.service["files-render"].service_name}"
  min_capacity       = 0
  max_capacity       = 1
}

resource "aws_appautoscaling_policy" "editor_render" {
  for_each = local.editor_render_scaling

  name               = "${local.name_prefix}-editor-render-${each.key}"
  policy_type        = "StepScaling"
  service_namespace  = aws_appautoscaling_target.editor_render.service_namespace
  scalable_dimension = aws_appautoscaling_target.editor_render.scalable_dimension
  resource_id        = aws_appautoscaling_target.editor_render.resource_id

  step_scaling_policy_configuration {
    adjustment_type         = "ExactCapacity"
    metric_aggregation_type = "Maximum"
    cooldown                = 60

    # Bounds are offsets from the alarm threshold: at or above it, or below it.
    step_adjustment {
      metric_interval_lower_bound = each.key == "start" ? 0 : null
      metric_interval_upper_bound = each.key == "stop" ? 0 : null
      scaling_adjustment          = each.value.capacity
    }
  }
}

resource "aws_cloudwatch_metric_alarm" "editor_render" {
  for_each = local.editor_render_scaling

  alarm_name          = "${local.name_prefix}-editor-render-${each.key}"
  alarm_description   = "Scales the editor render service to ${each.value.capacity}. Scaling signal, not an incident."
  namespace           = "Genfeed/Queues"
  metric_name         = "EditorRenderBacklog"
  dimensions          = { Service = "workers" }
  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = each.value.periods
  threshold           = 1
  comparison_operator = each.value.comparison
  # No data means workers is not reporting, which says nothing about the queue:
  # neither start a task nor stop one that may be rendering.
  treat_missing_data = "notBreaching"
  alarm_actions      = [aws_appautoscaling_policy.editor_render[each.key].arn]
}
