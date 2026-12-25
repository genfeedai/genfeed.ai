import Joi from 'joi';

/**
 * Discord bot configuration (for notifications service)
 */
export const discordBotSchema = {
  DISCORD_BOT_TOKEN: Joi.string().optional().allow(''),
  DISCORD_CLIENT_ID: Joi.string().optional().allow(''),
};

/**
 * Telegram bot configuration (for the notifications service and the API's bot webhook)
 */
export const telegramBotSchema = {
  TELEGRAM_BOT_TOKEN: Joi.string().optional().allow(''),
  TELEGRAM_BOT_USERNAME: Joi.string().optional().allow(''),
  TELEGRAM_WEBHOOK_SECRET: Joi.string().optional().allow(''),
};

/**
 * Apple push key for the mobile app (for notifications service): a JSON object
 * with `teamId`, `keyId` and the key's PEM text as `privateKey`
 */
export const apnsSchema = {
  APNS_CREDENTIALS: Joi.string().optional().allow(''),
};

/**
 * Resend email configuration (for notifications service)
 */
export const resendSchema = {
  RESEND_API_KEY: Joi.string().optional().allow(''),
};

/**
 * Twitch configuration (optional)
 */
export const twitchSchema = {
  TWITCH_CLIENT_ID: Joi.string().optional().allow(''),
};
