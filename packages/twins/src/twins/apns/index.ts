import { defineTwin, type Twin } from '../../twin.js';

/** A token starting with this belongs to neither Apple server. */
const INVALID_TOKEN_PREFIX = 'bad0';
/** A token starting with this belongs to a build run from Xcode. */
const SANDBOX_TOKEN_PREFIX = 'dev0';
/** A token starting with this belongs to a phone that removed the app. */
const REMOVED_TOKEN_PREFIX = 'dead';
const SANDBOX_HOST = 'api.sandbox.push.apple.com';

interface ApnsState {
  messages: Array<{ payload: unknown; token: string }>;
}

/**
 * A twin of Apple's push service (`POST /3/device/:token`). It answers over
 * HTTP/1.1, because the twin proxy does; Apple itself only speaks HTTP/2.
 */
export function createApnsTwin(): Twin {
  return defineTwin<ApnsState>({
    hosts: ['api.push.apple.com', SANDBOX_HOST],
    name: 'apns',
    routes({ app, state }) {
      app.post('/3/device/:token', async (c) => {
        if (!c.req.header('authorization')?.startsWith('bearer '))
          return c.json({ reason: 'MissingProviderToken' }, 403);
        if (!c.req.header('apns-topic'))
          return c.json({ reason: 'MissingTopic' }, 400);
        const token = c.req.param('token');
        if (token.startsWith(REMOVED_TOKEN_PREFIX))
          return c.json({ reason: 'Unregistered', timestamp: Date.now() }, 410);
        const isSandbox = c.req.header('x-forwarded-host') === SANDBOX_HOST;
        if (
          token.startsWith(INVALID_TOKEN_PREFIX) ||
          token.startsWith(SANDBOX_TOKEN_PREFIX) !== isSandbox
        )
          return c.json({ reason: 'BadDeviceToken' }, 400);
        state.messages.push({ payload: await c.req.json(), token });
        c.header('apns-id', `apns-message-${state.messages.length}`);
        return c.body(null, 200);
      });
    },
    state: () => ({ messages: [] }),
  });
}
