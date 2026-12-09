import { defineTwin, type Twin } from '../../twin.js';

export const TURNSTILE_HOSTS = ['challenges.cloudflare.com'] as const;

/** A token that starts with this fails the check, like the other twins' invalid keys. */
const INVALID_TOKEN_PREFIX = 'twin-invalid';

interface TurnstileState {
  verifications: number;
}

/**
 * A twin of Cloudflare Turnstile's server check
 * (`POST /turnstile/v0/siteverify`, form body `secret` and `response`): any
 * token passes, and one starting with `twin-invalid` fails with the error
 * code Cloudflare uses for a bad token.
 */
export function createTurnstileTwin(): Twin {
  return defineTwin<TurnstileState>({
    hosts: TURNSTILE_HOSTS,
    name: 'turnstile',
    routes({ app, state }) {
      app.post('/turnstile/v0/siteverify', async (c) => {
        const form = new URLSearchParams(await c.req.text());
        const token = form.get('response') ?? '';
        state.verifications += 1;
        if (!form.get('secret')) {
          return c.json({
            'error-codes': ['missing-input-secret'],
            success: false,
          });
        }
        if (token === '' || token.startsWith(INVALID_TOKEN_PREFIX)) {
          return c.json({
            'error-codes': ['invalid-input-response'],
            success: false,
          });
        }
        return c.json({
          'error-codes': [],
          success: true,
        });
      });
    },
    state: () => ({ verifications: 0 }),
  });
}
