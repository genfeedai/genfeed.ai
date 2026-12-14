import { defineTwin, type Twin } from '../../twin.js';

const EXPO_PUSH_HOSTS = ['exp.host'] as const;

/** A token containing this marker is rejected as `DeviceNotRegistered`. */
const INVALID_TOKEN_MARKER = 'twin-invalid';

interface ExpoPushMessage {
  to?: string;
  title?: string;
  body?: string;
  data?: Record<string, unknown>;
}

interface ExpoPushState {
  deliveredCount: number;
  messages: ExpoPushMessage[];
  ticketSequence: number;
}

/**
 * A twin of Expo's Push API (`POST /--/api/v2/push/send`): accepts either a
 * single push message or an array of messages and returns one ticket per
 * message. Tokens containing `twin-invalid` fail with `DeviceNotRegistered`.
 */
export function createExpoPushTwin(): Twin {
  return defineTwin<ExpoPushState>({
    hosts: EXPO_PUSH_HOSTS,
    name: 'expo-push',
    routes({ app, state }) {
      app.post('/--/api/v2/push/send', async (c) => {
        const raw: unknown = await c.req.json();
        const batch = Array.isArray(raw) ? raw : [raw];
        const tickets = batch.map((item) => {
          const message =
            item && typeof item === 'object' ? (item as ExpoPushMessage) : {};
          state.messages.push(message);
          const token = typeof message.to === 'string' ? message.to : '';
          if (!token || token.includes(INVALID_TOKEN_MARKER)) {
            return {
              details: { error: 'DeviceNotRegistered' },
              message: `"${token}" is not a registered push notification recipient`,
              status: 'error',
            };
          }
          state.deliveredCount += 1;
          state.ticketSequence += 1;
          return {
            id: `expo-ticket-${state.ticketSequence}`,
            status: 'ok',
          };
        });
        return c.json({ data: tickets });
      });
    },
    state: () => ({
      deliveredCount: 0,
      messages: [],
      ticketSequence: 0,
    }),
  });
}
