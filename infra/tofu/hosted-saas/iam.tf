# ── Task execution role (pull image, read secrets, write logs) ───────
data "aws_iam_policy_document" "ecs_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "execution" {
  name                 = "${local.name_prefix}-task-execution"
  assume_role_policy   = data.aws_iam_policy_document.ecs_assume.json
  permissions_boundary = local.permissions_boundary_arn
}

resource "aws_iam_role_policy_attachment" "execution_managed" {
  role       = aws_iam_role.execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

# Read the SSM app params (injected as task secrets) + decrypt with the default
# SSM KMS key.
data "aws_iam_policy_document" "execution_secrets" {
  statement {
    sid       = "ReadAppSsm"
    effect    = "Allow"
    actions   = ["ssm:GetParameters", "ssm:GetParameter", "ssm:GetParametersByPath"]
    resources = ["arn:aws:ssm:${data.aws_region.current.name}:${data.aws_caller_identity.current.account_id}:parameter${var.ssm_path}/*"]
  }
  dynamic "statement" {
    for_each = var.harness_seed_ssm_path == "" ? [] : [var.harness_seed_ssm_path]
    content {
      sid       = "ReadHarnessSeedSsm"
      effect    = "Allow"
      actions   = ["ssm:GetParameters", "ssm:GetParameter"]
      resources = ["arn:aws:ssm:${data.aws_region.current.name}:${data.aws_caller_identity.current.account_id}:parameter${statement.value}/*"]
    }
  }
  statement {
    sid       = "DecryptSsm"
    effect    = "Allow"
    actions   = ["kms:Decrypt"]
    resources = ["*"]
    condition {
      test     = "StringEquals"
      variable = "kms:ViaService"
      values   = ["ssm.${data.aws_region.current.name}.amazonaws.com"]
    }
  }
}

resource "aws_iam_role_policy" "execution_secrets" {
  name   = "read-app-ssm"
  role   = aws_iam_role.execution.id
  policy = data.aws_iam_policy_document.execution_secrets.json
}

# ── Task role (app runtime perms) ────────────────────────────────────
resource "aws_iam_role" "task" {
  name                 = "${local.name_prefix}-task"
  assume_role_policy   = data.aws_iam_policy_document.ecs_assume.json
  permissions_boundary = local.permissions_boundary_arn
}

data "aws_iam_policy_document" "task" {
  statement {
    sid    = "CdnBucket"
    effect = "Allow"
    actions = [
      "s3:GetObject", "s3:PutObject", "s3:DeleteObject", "s3:ListBucket",
    ]
    resources = [
      "arn:aws:s3:::${var.cdn_bucket}",
      "arn:aws:s3:::${var.cdn_bucket}/*",
    ]
  }

  statement {
    sid       = "PublishQueueMetrics"
    effect    = "Allow"
    actions   = ["cloudwatch:PutMetricData"]
    resources = ["*"]

    condition {
      test     = "StringEquals"
      variable = "cloudwatch:namespace"
      values   = ["Genfeed/Queues"]
    }
  }
}

resource "aws_iam_role_policy" "task" {
  name   = "app-runtime"
  role   = aws_iam_role.task.id
  policy = data.aws_iam_policy_document.task.json
}

# The DeviceCheck key lives outside the recursively injected app parameters.
# Only the API task can retrieve it, and only by its exact name.
resource "aws_iam_role" "api_task" {
  name                 = "${local.name_prefix}-api-task"
  assume_role_policy   = data.aws_iam_policy_document.ecs_assume.json
  permissions_boundary = local.permissions_boundary_arn
}

data "aws_iam_policy_document" "api_runtime" {
  source_policy_documents = [data.aws_iam_policy_document.task.json]
  statement {
    sid       = "ReadDeviceCheck"
    actions   = ["ssm:GetParameter"]
    resources = ["arn:aws:ssm:${data.aws_region.current.name}:${data.aws_caller_identity.current.account_id}:parameter/${var.project}/devicecheck/${var.environment}"]
  }
}

resource "aws_iam_role_policy" "api_runtime" {
  name   = "app-runtime"
  role   = aws_iam_role.api_task.id
  policy = data.aws_iam_policy_document.api_runtime.json
}

# ── Render task role (editor render workers only) ────────────────────
# files-render runs the same app runtime as files, plus scale-in protection
# for its own task while a render runs, so scaling the render service to zero
# cannot stop it mid-export
# (apps/server/files/src/processors/render-task-protection.service.ts).
# No other service can protect tasks: they keep the shared task role.
resource "aws_iam_role" "render_task" {
  name                 = "${local.name_prefix}-render-task"
  assume_role_policy   = data.aws_iam_policy_document.ecs_assume.json
  permissions_boundary = local.permissions_boundary_arn
}

resource "aws_iam_role_policy" "render_task_runtime" {
  name   = "app-runtime"
  role   = aws_iam_role.render_task.id
  policy = data.aws_iam_policy_document.task.json
}

data "aws_iam_policy_document" "render_task_protection" {
  statement {
    sid       = "ProtectOwnTaskFromScaleIn"
    effect    = "Allow"
    actions   = ["ecs:GetTaskProtection", "ecs:UpdateTaskProtection"]
    resources = ["arn:aws:ecs:${data.aws_region.current.name}:${data.aws_caller_identity.current.account_id}:task/${aws_ecs_cluster.main.name}/*"]
  }
}

resource "aws_iam_role_policy" "render_task_protection" {
  name   = "render-task-protection"
  role   = aws_iam_role.render_task.id
  policy = data.aws_iam_policy_document.render_task_protection.json
}

# Internet-facing mcp/notifications must not inherit the CDN Get/Put/Delete
# role. They keep an assumable task role so ECS can launch them, with no
# extra runtime permissions.
resource "aws_iam_role" "public_task" {
  name                 = "${local.name_prefix}-public-task"
  assume_role_policy   = data.aws_iam_policy_document.ecs_assume.json
  permissions_boundary = local.permissions_boundary_arn
}
