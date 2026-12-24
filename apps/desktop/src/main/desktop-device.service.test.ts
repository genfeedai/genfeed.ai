import { describe, expect, it } from 'bun:test';
import os from 'node:os';
import { DesktopDeviceService } from './desktop-device.service';

const createStore = () => {
  const values = new Map<string, string>();
  return {
    deleteValue: async (key: string) => {
      values.delete(key);
    },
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

  it('comes back as a new computer only after it was removed', async () => {
    const service = new DesktopDeviceService(createStore() as never, 'darwin');
    const first = await service.getDevice();
    await service.handleSignedOut();
    expect(await service.getDevice()).toEqual(first);

    await service.markRemoved();
    expect(await service.getDevice()).toEqual(first);
    await service.handleSignedOut();
    expect((await service.getDevice()).installKey).not.toBe(first.installKey);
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
