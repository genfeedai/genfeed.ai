import type {
  ArticleDeliveryMode,
  NewsletterDeliveryMode,
} from '../../constants/long-form-delivery.constant';

/** Publish, save as draft, or schedule an Article to a connected Ghost, WordPress, Medium, Dev.to or X account. */
export interface IArticleDeliveryRequest {
  credentialId: string;
  /** Brand the article lives in, when it is not the caller's active brand. */
  brandId?: string;
  /** Defaults to `publish` when omitted. */
  mode?: ArticleDeliveryMode;
  /** ISO publish time; required when `mode` is `schedule`. */
  scheduledDate?: string;
}

/** Deliver a Newsletter to a connected Beehiiv publication. */
export interface INewsletterDeliveryRequest {
  credentialId: string;
  mode: NewsletterDeliveryMode;
  /** ISO send time; required when `mode` is `schedule`. */
  scheduledDate?: string;
}
