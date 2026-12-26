# Outside uptime checks

`uptime.tf` checks the website, app login, API and MCP from eight regions every
30 seconds. An alarm emails after five minutes of failures from more than one
region, and again on recovery. The API address is `/v1/health/dependencies`,
which answers 503 when PostgreSQL or Redis does not answer.

Cost is about $9 a month: four health checks with HTTPS and four alarms.

## Turn it on

Nothing is created while `UPTIME_ALARM_SNS_TOPIC_ARN` is empty.

1. Release a build that serves `/v1/health/dependencies`.
2. Create the topic in **us-east-1** and subscribe the on-call address. Click the
   confirmation link in the email.

   ```sh
   aws sns create-topic --region us-east-1 --name genfeed-production-uptime
   aws sns subscribe --region us-east-1 --topic-arn <topic-arn> \
     --protocol email --notification-endpoint <address>
   ```

3. Let the deploy role manage alarms in us-east-1: allow
   `cloudwatch:PutMetricAlarm`, `DeleteAlarms`, `DescribeAlarms`, `TagResource`,
   `UntagResource` and `ListTagsForResource` on
   `arn:aws:cloudwatch:us-east-1:<account>:alarm:genfeed-production-uptime-*`.
4. Set the `UPTIME_ALARM_SNS_TOPIC_ARN` variable on the `production` GitHub
   environment to the topic ARN, then release.

## Prove an alert arrives

Never take production down for this. Check an address that always fails, using
the same alarm settings, then delete both.

```sh
ID=$(aws route53 create-health-check --caller-reference "drill-$(date +%s)" \
  --health-check-config 'Type=HTTPS,FullyQualifiedDomainName=api.genfeed.ai,Port=443,ResourcePath=/v1/uptime-drill,EnableSNI=true,RequestInterval=30,FailureThreshold=3' \
  --query HealthCheck.Id --output text)
aws cloudwatch put-metric-alarm --region us-east-1 \
  --alarm-name genfeed-production-uptime-drill \
  --namespace AWS/Route53 --metric-name HealthCheckPercentageHealthy \
  --dimensions Name=HealthCheckId,Value="$ID" --statistic Average \
  --period 60 --evaluation-periods 5 --threshold 85 \
  --comparison-operator LessThanThreshold --treat-missing-data breaching \
  --alarm-actions <topic-arn>
# After the email arrives:
aws cloudwatch delete-alarms --region us-east-1 --alarm-names genfeed-production-uptime-drill
aws route53 delete-health-check --health-check-id "$ID"
```

## When an alarm fires

1. Open the address named in the email.
2. API only: `/v1/health` answering while `/v1/health/dependencies` fails points
   at PostgreSQL or Redis; check their alarms in us-west-1.
3. Website and app are served by Vercel; API and MCP by ECS behind the load
   balancer.

## Uptime history

CloudWatch keeps `HealthCheckPercentageHealthy` for 15 months (hourly points
after 63 days). Availability for a period is the share of points at 85 or above.

```sh
aws cloudwatch get-metric-statistics --region us-east-1 --namespace AWS/Route53 \
  --metric-name HealthCheckPercentageHealthy \
  --dimensions Name=HealthCheckId,Value=<id> \
  --start-time <iso> --end-time <iso> --period 3600 --statistics Average
```

The checks and alarms run in the same AWS account as production, so an
account-wide suspension would silence them.
