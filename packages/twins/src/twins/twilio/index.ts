import { defineTwin, type Twin } from '../../twin.js';

/** The three API hosts, and WhatsApp's link that opens a chat with a number. */
export const TWILIO_HOSTS = [
  'api.twilio.com',
  'content.twilio.com',
  'messaging.twilio.com',
  'wa.me',
] as const;

/** An auth token that starts with this is refused, like the other twins' keys. */
const INVALID_TOKEN_PREFIX = 'twin-invalid';
const BASIC_PREFIX = /^Basic\s+/iu;
const JSON_SUFFIX = /\.json$/u;
const TEMPLATE_VARIABLE = /\{\{(\w+)\}\}/gu;

interface TwilioMessage {
  account_sid: string;
  body: string;
  date_created: string;
  date_updated: string;
  error_code: null;
  error_message: null;
  from: string;
  num_media: string;
  sid: string;
  status: 'queued' | 'delivered';
  to: string;
}

interface TwilioContent {
  friendly_name: string;
  language: string;
  sid: string;
  types: Record<string, { body?: string }>;
  variables: Record<string, string>;
}

interface TypingRequest {
  channel: string;
  messageId: string;
}

interface TwilioState {
  contents: Record<string, TwilioContent>;
  messages: Record<string, TwilioMessage>;
  sequence: number;
  typing: string[];
}

function isRefused(authorization: string | undefined): boolean {
  const credentials = Buffer.from(
    (authorization ?? '').replace(BASIC_PREFIX, ''),
    'base64',
  ).toString('utf8');
  const token = credentials.slice(credentials.indexOf(':') + 1);
  return (
    !credentials.includes(':') ||
    token === '' ||
    token.startsWith(INVALID_TOKEN_PREFIX)
  );
}

function errorBody(status: number, code: number, message: string) {
  return {
    code,
    message,
    more_info: `https://www.twilio.com/docs/errors/${code}`,
    status,
  };
}

/** A body that is not JSON reads as empty, so its required fields are missing. */
function parseBody<Body extends object>(raw: string): Partial<Body> {
  try {
    return JSON.parse(raw) as Partial<Body>;
  } catch {
    return {};
  }
}

/** The text a person sees: the stored body with the sent values, else the samples. */
function renderBody(
  content: TwilioContent,
  sent: Partial<Record<string, string>>,
) {
  const [type] = Object.values(content.types);
  const values = { ...content.variables, ...sent };
  return (type?.body ?? '').replaceAll(
    TEMPLATE_VARIABLE,
    (placeholder, name: string) => values[name] ?? placeholder,
  );
}

/**
 * A stateful twin of the Twilio calls WhatsApp uses, read from twilio.com/docs
 * on 2026-12-20: send a message (text, media or a stored one), read it back,
 * store a message with reply buttons, and show "typing". A message reads as
 * delivered once it is fetched. `wa.me/<number>?text=` answers with the text it
 * would put in the chat box. The twin never writes to the app's webhook.
 */
export function createTwilioTwin(): Twin {
  return defineTwin<TwilioState>({
    hosts: TWILIO_HOSTS,
    name: 'twilio',
    routes({ app, state }) {
      const nextSid = (prefix: string): string => {
        state.sequence += 1;
        return `${prefix}${state.sequence.toString(16).padStart(32, '0')}`;
      };
      for (const path of ['/2010-04-01/*', '/v1/*', '/v3/*']) {
        app.use(path, async (c, next) => {
          if (isRefused(c.req.header('authorization'))) {
            return c.json(errorBody(401, 20003, 'Authenticate'), 401);
          }
          await next();
        });
      }
      app.post('/2010-04-01/Accounts/:account/Messages.json', async (c) => {
        const form = new URLSearchParams(await c.req.text());
        const to = form.get('To');
        const from = form.get('From');
        const contentSid = form.get('ContentSid');
        const content = contentSid ? state.contents[contentSid] : undefined;
        const media = form.getAll('MediaUrl');
        if (!to) {
          return c.json(
            errorBody(400, 21604, "A 'To' phone number is required."),
            400,
          );
        }
        if (!from) {
          return c.json(
            errorBody(400, 21603, "A 'From' phone number is required."),
            400,
          );
        }
        if (contentSid && !content) {
          return c.json(
            errorBody(400, 21655, 'The ContentSid is invalid.'),
            400,
          );
        }
        if (!content && !form.get('Body') && media.length === 0) {
          return c.json(
            errorBody(400, 21602, 'Message body is required.'),
            400,
          );
        }
        const now = new Date().toUTCString();
        const message: TwilioMessage = {
          account_sid: c.req.param('account'),
          body: content
            ? renderBody(
                content,
                parseBody<Record<string, string>>(
                  form.get('ContentVariables') ?? '',
                ),
              )
            : (form.get('Body') ?? ''),
          date_created: now,
          date_updated: now,
          error_code: null,
          error_message: null,
          from,
          num_media: String(media.length),
          sid: nextSid('SM'),
          status: 'queued',
          to,
        };
        state.messages[message.sid] = message;
        return c.json(message, 201);
      });
      app.get('/2010-04-01/Accounts/:account/Messages/:file', (c) => {
        const message =
          state.messages[c.req.param('file').replace(JSON_SUFFIX, '')];
        if (!message) {
          return c.json(
            errorBody(404, 20404, 'The requested resource was not found'),
            404,
          );
        }
        message.status = 'delivered';
        return c.json(message);
      });
      app.post('/v1/Content', async (c) => {
        const body = parseBody<TwilioContent>(await c.req.text());
        if (!body.language || !body.types) {
          return c.json(
            errorBody(400, 20001, 'language and types are required.'),
            400,
          );
        }
        const content: TwilioContent = {
          friendly_name: body.friendly_name ?? '',
          language: body.language,
          sid: nextSid('HX'),
          types: body.types,
          variables: body.variables ?? {},
        };
        state.contents[content.sid] = content;
        return c.json(content, 201);
      });
      app.post('/v3/Indicators/Typing.json', async (c) => {
        const { channel, messageId } = parseBody<TypingRequest>(
          await c.req.text(),
        );
        if (channel !== 'whatsapp' || !messageId) {
          return c.json(
            errorBody(400, 20001, 'channel and messageId are required.'),
            400,
          );
        }
        state.typing.push(messageId);
        return c.json({ success: true });
      });
      app.get('/__twin/messages', (c) =>
        c.json({ data: Object.values(state.messages) }),
      );
      app.get('/:number{\\d+}', (c) => c.text(c.req.query('text') ?? ''));
    },
    state: () => ({ contents: {}, messages: {}, sequence: 0, typing: [] }),
  });
}
