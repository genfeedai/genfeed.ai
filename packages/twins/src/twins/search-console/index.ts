import { defineTwin, type Twin } from '../../twin.js';

export function createSearchConsoleTwin(): Twin {
  return defineTwin({
    name: 'search-console',
    hosts: ['searchconsole.googleapis.com'],
    state: () => ({ inspections: 0 }),
    routes({ app, state }) {
      app.post('/v1/urlInspection/index:inspect', async (c) => {
        const auth = c.req.header('authorization');
        if (
          !auth?.startsWith('Bearer ') ||
          auth.startsWith('Bearer twin-invalid')
        )
          return c.json(
            { error: { code: 401, status: 'UNAUTHENTICATED' } },
            401,
          );
        const body = await c.req.json().catch(() => null);
        if (!body?.siteUrl || !body.inspectionUrl)
          return c.json(
            { error: { code: 400, status: 'INVALID_ARGUMENT' } },
            400,
          );
        state.inspections++;
        const missing = body.inspectionUrl.includes('/not-indexed');
        return c.json({
          inspectionResult: {
            indexStatusResult: {
              coverageState: missing
                ? 'Crawled - currently not indexed'
                : 'Submitted and indexed',
              verdict: missing ? 'NEUTRAL' : 'PASS',
            },
          },
        });
      });
    },
  });
}
