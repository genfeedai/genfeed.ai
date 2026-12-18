import { defineTwin, type Twin } from '../../twin.js';

interface DeviceState {
  devices: Record<string, { bit0: boolean; bit1: boolean }>;
}

/** Each fixture token identifies one simulated phone. No Apple credentials are needed. */
export function createDeviceCheckTwin(): Twin {
  return defineTwin<DeviceState>({
    name: 'device-check',
    hosts: ['api.devicecheck.apple.com'],
    state: () => ({ devices: {} }),
    routes({ app, state }) {
      for (const action of ['query_two_bits', 'update_two_bits']) {
        app.post(`/v1/${action}`, async (c) => {
          if (!c.req.header('authorization')?.startsWith('Bearer '))
            return c.text('Unauthorized', 401);
          const body = await c.req.json().catch(() => null);
          const token = body?.device_token;
          if (
            typeof token !== 'string' ||
            !token ||
            token.startsWith('twin-invalid') ||
            !body.transaction_id ||
            !Number.isFinite(body.timestamp)
          )
            return c.text('Bad Request', 400);
          const key = `phone:${token}`;
          if (action === 'query_two_bits') {
            const bits = state.devices[key];
            return bits ? c.json(bits) : c.text('Bit State Not Found');
          }
          const { bit0, bit1 } = body;
          if (typeof bit0 !== 'boolean' || typeof bit1 !== 'boolean')
            return c.text('Bad Request', 400);
          state.devices[key] = { bit0, bit1 };
          return c.body(null, 200);
        });
      }
    },
  });
}
