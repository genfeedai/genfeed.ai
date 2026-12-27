/** Stable wire codes for POST /services/facebook/verify. */
export enum FacebookOAuthVerifyErrorCode {
  /** A new connection: Facebook returned no Page and no ads access. */
  PAGE_NOT_SHARED = 'facebook_page_not_shared',
  /** A reconnect of a Page that Facebook did not return this time. */
  PAGE_NOT_SHARED_ON_RECONNECT = 'facebook_page_not_shared_on_reconnect',
}
