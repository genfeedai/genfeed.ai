import { defineTwin, type Twin } from '../../twin.js';

/** Meta's link that opens a Messenger chat with a Page. */
export const MESSENGER_HOSTS = ['m.me'] as const;

export function createMessengerTwin(): Twin {
  return defineTwin({
    hosts: MESSENGER_HOSTS,
    name: 'messenger',
    routes({ app }) {
      app.get('/:page', (context) =>
        context.json({
          page: context.req.param('page'),
          ref: context.req.query('ref') ?? null,
        }),
      );
    },
    state: () => ({}),
  });
}
