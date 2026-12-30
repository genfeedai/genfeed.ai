import { randomUUID } from 'node:crypto';
import type { IAgentLocalTurnStartInput } from '@genfeedai/contracts/interfaces/ai/agent-external-turn.interface';
import type { DesktopKeyValueStore } from './store.service';

const INSTALL_KEY = 'agentInstallKey';
const REMOVED_KEY = 'agentInstallRemoved';

const DEVICE_NAMES: Partial<Record<NodeJS.Platform, string>> = {
  darwin: 'Mac',
  win32: 'Windows PC',
};

/** The kind of computer: the hostname often holds a person's name. */
export const describeComputer = (
  platform: NodeJS.Platform = process.platform,
): string => DEVICE_NAMES[platform] ?? 'Linux computer';

export type DesktopDevice = Pick<
  IAgentLocalTurnStartInput,
  'deviceName' | 'installKey'
>;

/**
 * Tells Genfeed one computer from another. The key is random and the name is
 * the kind of computer: the hostname often holds a person's name, so it stays
 * here.
 */
export class DesktopDeviceService {
  private device: Promise<DesktopDevice> | null = null;

  constructor(
    private readonly store: DesktopKeyValueStore,
    private readonly platform: NodeJS.Platform = process.platform,
  ) {}

  getDevice(): Promise<DesktopDevice> {
    this.device ??= this.load().catch((error: unknown) => {
      this.device = null;
      throw error;
    });
    return this.device;
  }

  /** The member took this computer off their list. */
  async markRemoved(): Promise<void> {
    await this.store.setValue(REMOVED_KEY, 'true');
  }

  /** A removed computer comes back as a new one with the next sign-in. */
  async handleSignedOut(): Promise<void> {
    if (!(await this.store.getValue(REMOVED_KEY))) return;
    await this.store.deleteValue(INSTALL_KEY);
    await this.store.deleteValue(REMOVED_KEY);
    this.device = null;
  }

  private async load(): Promise<DesktopDevice> {
    let installKey = await this.store.getValue(INSTALL_KEY);
    if (!installKey) {
      installKey = randomUUID();
      await this.store.setValue(INSTALL_KEY, installKey);
    }
    return {
      deviceName: describeComputer(this.platform),
      installKey,
    };
  }
}
