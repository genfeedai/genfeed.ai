# Private subnets (2 AZ) for ECS tasks + ElastiCache.
# Private Fargate tasks egress (ECR pull, ElevenLabs/Stripe/etc.) through a
# lightweight fck-nat t4g.nano instance (~$3.50/mo + $3.60 EIP) instead of a
# Managed NAT Gateway (~$34.42/mo + $3.60 EIP) for ~13 GB/mo egress.
# ALB stays in the existing public subnets.
resource "aws_subnet" "private" {
  for_each          = var.private_subnet_cidrs
  vpc_id            = var.vpc_id
  availability_zone = each.key
  cidr_block        = each.value
  tags              = { Name = "${local.name_prefix}-private-${each.key}" }
}

data "aws_ami" "fck_nat" {
  most_recent = true
  owners      = ["568608671756"]

  filter {
    name   = "name"
    values = ["fck-nat-al2023-hvm-*-arm64-ebs"]
  }
  filter {
    name   = "state"
    values = ["available"]
  }
}

resource "aws_security_group" "nat" {
  name_prefix = "${local.name_prefix}-nat-"
  vpc_id      = var.vpc_id
  description = "fck-nat instance for private subnet egress"

  ingress {
    description = "All traffic from private ECS/cache subnets"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = values(var.private_subnet_cidrs)
  }

  egress {
    description = "All outbound internet egress"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = { Name = "${local.name_prefix}-nat" }
  lifecycle { create_before_destroy = true }
}

resource "aws_network_interface" "nat" {
  subnet_id         = var.nat_public_subnet_id
  security_groups   = [aws_security_group.nat.id]
  source_dest_check = false
  tags              = { Name = "${local.name_prefix}-nat" }
}

resource "aws_eip" "nat_instance" {
  domain = "vpc"
  tags   = { Name = "${local.name_prefix}-nat" }
}

resource "aws_eip_association" "nat" {
  allocation_id        = aws_eip.nat_instance.id
  network_interface_id = aws_network_interface.nat.id
}

resource "aws_instance" "nat" {
  ami           = data.aws_ami.fck_nat.id
  instance_type = "t4g.nano"

  network_interface {
    network_interface_id = aws_network_interface.nat.id
    device_index         = 0
  }

  maintenance_options {
    auto_recovery = "default"
  }

  metadata_options {
    http_endpoint = "enabled"
    http_tokens   = "required"
  }

  root_block_device {
    encrypted   = true
    volume_type = "gp3"
    volume_size = 8
  }

  tags = { Name = "${local.name_prefix}-nat" }

  lifecycle {
    # Pin the running AMI so future CI deploys never replace the live NAT host.
    ignore_changes = [ami]
  }
}

resource "aws_route_table" "private" {
  vpc_id = var.vpc_id
  route {
    cidr_block           = "0.0.0.0/0"
    network_interface_id = aws_network_interface.nat.id
  }
  tags = { Name = "${local.name_prefix}-private" }
}

resource "aws_route_table_association" "private" {
  for_each       = aws_subnet.private
  subnet_id      = each.value.id
  route_table_id = aws_route_table.private.id
}
