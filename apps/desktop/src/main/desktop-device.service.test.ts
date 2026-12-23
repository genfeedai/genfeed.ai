import { describe, expect, it } from 'bun:test';
import os from 'node:os';
import { DesktopDeviceService } from './desktop-device.service';

const createStore = () => {
  const values = new Map<string, string>();
  return {
    getValue: async (key: string) => values.get(key) ?? null,
    setValue: async (key: string, value: string) => {
      values.set(key, value);
    },
  };
};

describe('DesktopDeviceService', () => {
  it('keeps one key per installation, also across restarts', async () => {
    const store = createStore();
    const service = new DesktopDeviceService(store as never, 'darwin');
    const [first, second] = await Promise.all([
      service.getDevice(),
      service.getDevice(),
    ]);
    const restarted = await new DesktopDeviceService(
      store as never,
      'darwin',
    ).getDevice();

    expect(second).toEqual(first);
    expect(restarted).toEqual(first);
  });

  it('names the kind of computer and never the host', async () => {
    const device = await new DesktopDeviceService(
      createStore() as never,
      'win32',
    ).getDevice();

    expect(device.deviceName).toBe('Windows PC');
    expect(JSON.stringify(device)).not.toContain(os.hostname());
  });
});
