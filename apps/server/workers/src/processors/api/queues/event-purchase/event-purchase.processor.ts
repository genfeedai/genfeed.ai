import {
  buildMetaPurchase,
  sendMetaPurchase,
} from '@api/events/event-meta-purchase';
import {
  EVENT_PURCHASE_QUEUE,
  type EventPurchaseJobData,
} from '@genfeedai/contracts/queue';
import { LoggerService } from '@libs/logger/logger.service';
import { PrismaService } from '@libs/prisma/prisma.service';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { ConfigService } from '@workers/config/config.service';
import type { Job } from 'bullmq';

@Processor(EVENT_PURCHASE_QUEUE, { concurrency: 2 })
export class EventPurchaseProcessor extends WorkerHost {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly logger: LoggerService,
  ) {
    super();
  }

  async process(job: Job<EventPurchaseJobData>): Promise<void> {
    const token = this.config.get('META_CAPI_ACCESS_TOKEN')?.trim();
    const pixelId = this.config.get('META_CAPI_PIXEL_ID')?.trim();
    if (!token || !pixelId) {
      this.logger.debug('Meta purchase reporting is not configured');
      return;
    }
    const { checkoutId, orderId, amountCents } = job.data;
    // tenant-scope-ignore: one anonymous event checkout identified by its internal id and order id.
    const checkout = await this.prisma.eventOrderCheckout.findFirst({
      where: {
        id: checkoutId,
        orderId,
        status: 'paid',
      },
      select: {
        metaConsent: true,
        paidAt: true,
        filmTier: true,
        order: {
          select: {
            id: true,
            isDeleted: true,
            slug: true,
            currency: true,
            locale: true,
            email: true,
          },
        },
      },
    });
    if (!checkout || checkout.order.isDeleted) return;
    const event = buildMetaPurchase(checkout, amountCents);
    if (event)
      await sendMetaPurchase(
        event,
        pixelId,
        token,
        this.config.get('META_CAPI_TEST_EVENT_CODE')?.trim(),
      );
  }
}
