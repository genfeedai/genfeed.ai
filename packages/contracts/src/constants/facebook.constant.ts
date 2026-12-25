/** Most Pages one Facebook connect can add, so a large portfolio cannot hold a request open. */
export const FACEBOOK_MAX_SELECTED_PAGES = 25;

/** The Page webhook field that delivers comments on a Page's posts. */
export const FACEBOOK_FEED_WEBHOOK_FIELD = 'feed';

/** The permission Meta requires to subscribe a Page to the app's webhooks. */
export const FACEBOOK_PAGE_WEBHOOK_SCOPE = 'pages_manage_metadata';

/** The Page webhook field that delivers messages people send to a Page. */
export const FACEBOOK_MESSENGER_WEBHOOK_FIELD = 'messages';

/**
 * What Genfeed's own Page needs beside `messages` for people to talk to the
 * agent: button presses, and connect links opened in a chat that exists.
 */
export const MESSENGER_BOT_WEBHOOK_FIELDS = [
  'messaging_postbacks',
  'messaging_referrals',
] as const;

/** The permission Meta requires to read and send Messenger messages as a Page. */
export const FACEBOOK_MESSENGER_SCOPE = 'pages_messaging';

/**
 * A Page may answer a person (message type RESPONSE) for 24 hours after that
 * person's last message. After that Meta rejects the send.
 *
 * @see https://developers.facebook.com/docs/messenger-platform/send-messages#messaging_types
 */
export const FACEBOOK_MESSENGER_REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;

/** The permission Meta requires to create and end a live video on a Page. */
export const FACEBOOK_LIVE_VIDEO_SCOPE = 'publish_video';

/**
 * Whether Genfeed offers Facebook Live. One switch for the permission asked for
 * at sign-in and the "Go live" action. Off until Meta approves the permission:
 * without that approval it only works for people with a role on the Meta app.
 */
export const IS_FACEBOOK_LIVE_OFFERED: boolean = false;

/** Where a Facebook live video stands on its post. */
export const FACEBOOK_LIVE_STATES = ['live', 'ended'] as const;
