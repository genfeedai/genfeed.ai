import express, { type RequestHandler } from 'express';

/**
 * Chat apps that sign the exact request bytes: Discord (Ed25519 over the JSON
 * interaction) and Slack (HMAC over the JSON event or the form post).
 */
const SIGNED_BOT_WEBHOOKS = ['discord', 'slack'] as const;

const BOT_WEBHOOK_BODY_LIMIT = '1mb';

/**
 * Parses a signed chat-app webhook as JSON or as a form, and keeps the bytes
 * as `rawBody` so the handler can check the signature. It has to run before
 * the API's own body parsers, which would read the body and drop the bytes.
 */
export function createSignedBotWebhookBodyParser(
  apiPrefix: string,
): RequestHandler {
  const paths = new Set<string>(
    SIGNED_BOT_WEBHOOKS.map((platform) =>
      `/${apiPrefix}/webhooks/bot/${platform}`.toLowerCase(),
    ),
  );
  const keepBytes = (request: object, _response: unknown, body: Buffer) => {
    Object.assign(request, { rawBody: body });
  };
  const parseJson = express.json({
    limit: BOT_WEBHOOK_BODY_LIMIT,
    verify: keepBytes,
  });
  const parseForm = express.urlencoded({
    extended: false,
    limit: BOT_WEBHOOK_BODY_LIMIT,
    verify: keepBytes,
  });

  return (request, response, next) => {
    const pathname = request.url?.split('?', 1)[0]?.toLowerCase();
    const route = pathname?.endsWith('/') ? pathname.slice(0, -1) : pathname;
    if (request.method !== 'POST' || !route || !paths.has(route)) {
      next();
      return;
    }

    // Each parser skips a body of the other type, so one of them reads it.
    parseJson(request, response, (error?: unknown) => {
      if (error) {
        next(error);
        return;
      }
      parseForm(request, response, next);
    });
  };
}
