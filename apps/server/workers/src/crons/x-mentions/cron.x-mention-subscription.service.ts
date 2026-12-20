import { XMentionSubscriptionService } from '@api/services/reply-bot/x-mention-subscription.service';
import { Injectable } from '@nestjs/common';

/** Keeps the paid X mention subscription matched to its switch and limit (#13965). */
@Injectable()
export class CronXMentionSubscriptionService {
  constructor(private readonly subscriptions: XMentionSubscriptionService) {}

  reconcileSubscription() {
    return this.subscriptions.reconcile();
  }
}
