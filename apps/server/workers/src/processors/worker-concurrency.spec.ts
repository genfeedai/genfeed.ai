import { WorkflowExecutionProcessor } from '@workers/processors/api/collections/workflows/services/workflow-execution.processor';
import { CreditDeductionProcessor } from '@workers/processors/api/queues/credit-deduction/credit-deduction.processor';
import { LlmCostSettlementProcessor } from '@workers/processors/api/queues/llm-cost-settlement/llm-cost-settlement.processor';
import { MediaDeliveryProcessor } from '@workers/processors/api/queues/media-delivery.processor';
import { NotificationDeliveryProcessor } from '@workers/processors/api/queues/notification-delivery/notification-delivery.processor';
import { WebhookClientProcessor } from '@workers/processors/api/services/webhook-client/webhook-client.processor';
import { PlatformSchedulesProcessor } from '@workers/scheduling/platform-schedules.processor';
import { describe, expect, it } from 'vitest';

describe('worker processor concurrency configuration', () => {
  it.each([
    ['PlatformSchedulesProcessor', PlatformSchedulesProcessor, 5],
    ['WebhookClientProcessor', WebhookClientProcessor, 10],
    ['NotificationDeliveryProcessor', NotificationDeliveryProcessor, 10],
    ['CreditDeductionProcessor', CreditDeductionProcessor, 5],
    ['LlmCostSettlementProcessor', LlmCostSettlementProcessor, 5],
    ['MediaDeliveryProcessor', MediaDeliveryProcessor, 8],
  ])(
    '%s configures concurrent worker execution (%i)',
    (_name, ProcessorClass, expectedConcurrency) => {
      expect(
        Reflect.getMetadata('bullmq:worker_metadata', ProcessorClass),
      ).toMatchObject({ concurrency: expectedConcurrency });
    },
  );

  it('WorkflowExecutionProcessor raises concurrency and per-minute throughput limiter', () => {
    expect(
      Reflect.getMetadata('bullmq:worker_metadata', WorkflowExecutionProcessor),
    ).toMatchObject({
      concurrency: 10,
      limiter: { duration: 60_000, max: 120 },
    });
  });
});
