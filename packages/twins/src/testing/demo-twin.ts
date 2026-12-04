import { defineTwin } from '../twin.js';

export interface DemoState {
  widgets: Array<{ id: string; name: string }>;
}

/** A two-route twin that proves the engine; it stands for no real provider. */
export const demoTwin = defineTwin<DemoState>({
  hosts: ['api.demo.example.com'],
  name: 'demo',
  routes({ app, state }) {
    app.post('/v1/widgets', async (c) => {
      const body = await c.req.json<{ name: string }>();
      const widget = { id: `wid_${state.widgets.length + 1}`, name: body.name };
      state.widgets.push(widget);
      return c.json(widget, 201);
    });
    app.get('/v1/origin', (c) =>
      c.json({ host: c.req.header('x-forwarded-host') ?? null }),
    );
    app.get('/v1/widgets/:id', (c) => {
      const widget = state.widgets.find(
        (item) => item.id === c.req.param('id'),
      );
      return widget ? c.json(widget) : c.json({ error: 'not_found' }, 404);
    });
  },
  state: () => ({ widgets: [] }),
});
