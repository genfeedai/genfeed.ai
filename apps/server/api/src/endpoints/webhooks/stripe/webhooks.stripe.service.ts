import { StripeCheckoutWebhookHandler } from '@api/endpoints/webhooks/stripe/handlers/stripe-checkout-webhook.handler';
import { StripeCustomerWebhookHandler } from '@api/endpoints/webhooks/stripe/handlers/stripe-customer-webhook.handler';
import { StripeInvoiceWebhookHandler } from '@api/endpoints/webhooks/stripe/handlers/stripe-invoice-webhook.handler';
import { StripePaymentWebhookHandler } from '@api/endpoints/webhooks/stripe/handlers/stripe-payment-webhook.handler';
import { StripeSubscriptionWebhookHandler } from '@api/endpoints/webhooks/stripe/handlers/stripe-subscription-webhook.handler';
import type { StripeWebhookEvent } from '@api/endpoints/webhooks/stripe/stripe-webhook.util';
import { EventFulfilmentService } from '@api/events/event-fulfilment.service';
import type {
  StripeCharge,
  StripeCheckoutSession,
  StripeCustomer,
  StripeDispute,
  StripeInvoice,
  StripeSubscription,
} from '@api/services/integrations/stripe/services/stripe.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/**
 * Routes Stripe webhook events to per-concern handlers.
 *
 * All billing logic lives in the handlers under ./handlers; this service
 * only dispatches on the event type.
 */
@Traced()
@Injectable()
export class StripeWebhookService {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly loggerService: LoggerService,

    private readonly subscriptionHandler: StripeSubscriptionWebhookHandler,
    private readonly checkoutHandler: StripeCheckoutWebhookHandler,
    private readonly invoiceHandler: StripeInvoiceWebhookHandler,
    private readonly customerHandler: StripeCustomerWebhookHandler,
    private readonly paymentHandler: StripePaymentWebhookHandler,
    private readonly eventFulfilment: EventFulfilmentService,
  ) {}

  async handleWebhookEvent(event: StripeWebhookEvent, url: string) {
    switch (event.type) {
      case 'customer.subscription.created': {
        await this.subscriptionHandler.handleSubscriptionCreated(
          event.data.object as StripeSubscription,
          url,
        );
        break;
      }

      case 'customer.subscription.updated': {
        await this.subscriptionHandler.handleSubscriptionUpdated(
          event.data.object as StripeSubscription,
          url,
        );
        break;
      }

      case 'customer.subscription.deleted': {
        await this.subscriptionHandler.handleSubscriptionDeleted(
          event.data.object as StripeSubscription,
          url,
        );
        break;
      }

      case 'checkout.session.async_payment_succeeded': {
        const session = event.data.object as StripeCheckoutSession;
        // Any event order, photos or film, waits here for a delayed payment.
        if (session.metadata?.type === 'event-pack')
          await this.eventFulfilment.handleCheckoutCompleted(session);
        break;
      }
      case 'checkout.session.completed': {
        const session = event.data.object as StripeCheckoutSession;
        // Event page orders belong to no organization and no account, so they
        // are fulfilled outside the billing handler.
        if (session.metadata?.type === 'event-pack') {
          await this.eventFulfilment.handleCheckoutCompleted(session);
          break;
        }
        await this.checkoutHandler.handleCheckoutCompleted(session, url);
        const paymentIntentId =
          typeof session.payment_intent === 'string'
            ? session.payment_intent
            : session.payment_intent?.id;
        if (session.mode === 'payment' && paymentIntentId) {
          await this.paymentHandler.applyEarlierReversals({ paymentIntentId });
        }
        break;
      }

      case 'invoice.paid': {
        const invoice = event.data.object as StripeInvoice;
        await this.invoiceHandler.handleInvoicePaid(invoice, url);
        await this.paymentHandler.applyEarlierReversals({
          invoiceId: invoice.id,
        });
        break;
      }

      case 'invoice.payment_failed': {
        await this.invoiceHandler.handleInvoicePaymentFailed(
          event.data.object as StripeInvoice,
          url,
        );
        break;
      }

      case 'charge.refunded': {
        const charge = event.data.object as StripeCharge;
        if (charge.metadata?.type === 'event-film') {
          await this.eventFulfilment.revokeFilm(charge);
          break;
        }
        await this.paymentHandler.handleChargeRefunded(
          event.data.object as StripeCharge,
        );
        break;
      }

      case 'charge.dispute.created': {
        await this.paymentHandler.handleDisputeCreated(
          event.data.object as StripeDispute,
        );
        break;
      }

      case 'charge.dispute.closed': {
        await this.paymentHandler.handleDisputeClosed(
          event.data.object as StripeDispute,
        );
        break;
      }

      // Marketplace payment webhooks use a separate endpoint and account.

      case 'customer.created': {
        this.customerHandler.handleCustomerCreated(
          event.data.object as StripeCustomer,
          url,
        );
        break;
      }

      case 'customer.updated': {
        await this.customerHandler.handleCustomerUpdated(
          event.data.object as StripeCustomer,
          url,
        );
        break;
      }

      default:
        this.loggerService.log(
          `${this.constructorName} ${url} unhandled event type: ${event.type}`,
        );
    }
  }
}
