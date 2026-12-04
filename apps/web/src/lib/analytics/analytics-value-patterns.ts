/** Value shapes the analytics scrub drops or templates before an event leaves the browser. */
export const EMAIL_LIKE_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const CREDENTIAL_LIKE_RE =
  /^(?:bearer\s+|eyJ[A-Za-z0-9_-]+\.|p(?:hc|hx)_[A-Za-z0-9]+|(?:pk|sk)_(?:live|test)_[A-Za-z0-9]+|(?:cs|pi|pm|seti|src|tok)_[A-Za-z0-9_]+$)/i;
export const PAYMENT_CARD_LIKE_RE = /^\d{13,19}$/;
/**
 * A property value worth sanitising as a URL: absolute or path-relative, in
 * any scheme casing, after trimming (campaign params arrive verbatim).
 */
export const URL_LIKE_RE = /^(?:https?:\/\/|\/)/i;
/**
 * Any other value still carrying a URL marker (`scheme:/`, `scheme:\`, `//`,
 * a URL embedded mid-string, backslash forms) cannot be templated safely, so
 * it is dropped rather than passed through.
 */
export const EMBEDDED_URL_RE = /[a-z][a-z0-9+.-]*:[\\/]|[\\/]{2}/i;
