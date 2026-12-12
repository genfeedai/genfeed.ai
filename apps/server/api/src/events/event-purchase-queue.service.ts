import { setTimeout as delay } from 'node:timers/promises';
import {
  EVENT_PURCHASE_QUEUE,
  type EventPurchaseJobData,
} from '@genfeedai/contracts/queue';
import { Traced } from '@libs/tracing/traced';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';

@Traced()
@Injectable()
export class EventPurchaseQueueService {
  constructor(
    @InjectQueue(EVENT_PURCHASE_QUEUE)
    private readonly queue: Queue<EventPurchaseJobData>,
  ) {}

  async enqueue(data: EventPurchaseJobData): Promise<void> {
    // A lost Redis acknowledgement can leave a job already running. Keep
    // its id past the short producer retries as well as retrying Graph in BullMQ.
    for (let attempt = 0; ; attempt++) {
      try {
        await this.queue.add('purchase', data, {
          attempts: 5,
          backoff: { delay: 30_000, type: 'exponential' },
          jobId: `event-purchase-${data.orderId}`,
          removeOnComplete: { age: 3600, count: 1000 },
          removeOnFail: { age: 86400, count: 1000 },
        });
        return;
      } catch (error) {
        if (attempt === 2) throw error;
        await delay(100 * 2 ** attempt);
      }
    }
  }
}
