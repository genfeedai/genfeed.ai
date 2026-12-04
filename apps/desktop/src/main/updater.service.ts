import type { AppUpdater } from 'electron-updater';

export interface IDesktopUpdaterDeps {
  autoUpdater: Pick<
    AppUpdater,
    | 'autoDownload'
    | 'autoInstallOnAppQuit'
    | 'checkForUpdates'
    | 'logger'
    | 'on'
  >;
  initialCheckDelayMs?: number;
  isPackaged: boolean;
  notify: (notification: { body: string; title: string }) => void;
  onError: (error: unknown, context?: Record<string, unknown>) => void;
}

export class DesktopUpdaterService {
  private initialCheckTimer: ReturnType<typeof setTimeout> | null = null;
  private isInitialized = false;

  constructor(private readonly deps: IDesktopUpdaterDeps) {}

  initialize(): void {
    if (this.isInitialized) {
      return;
    }
    // Auto-update only runs in a packaged build; dev and smoke runs have no update feed.
    if (!this.deps.isPackaged) {
      return;
    }
    this.isInitialized = true;

    const { autoUpdater } = this.deps;
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    // electron-updater logs to console by default; route the signal we care about through telemetry instead.
    autoUpdater.logger = null;

    autoUpdater.on('update-available', (info) => {
      this.deps.notify({
        body: `Genfeed ${info.version} is downloading in the background.`,
        title: 'Update available',
      });
    });
    autoUpdater.on('update-downloaded', (info) => {
      this.deps.notify({
        body: `Genfeed ${info.version} will install the next time you quit.`,
        title: 'Update ready',
      });
    });
    autoUpdater.on('error', (error: Error) => {
      this.deps.onError(error, { source: 'auto-updater' });
    });

    const delayMs = this.deps.initialCheckDelayMs ?? 0;
    if (delayMs > 0) {
      this.initialCheckTimer = setTimeout(() => {
        this.initialCheckTimer = null;
        void this.checkForUpdates();
      }, delayMs);
      this.initialCheckTimer.unref?.();
    } else {
      void this.checkForUpdates();
    }
  }

  dispose(): void {
    if (this.initialCheckTimer) {
      clearTimeout(this.initialCheckTimer);
      this.initialCheckTimer = null;
    }
  }

  async checkForUpdates(): Promise<void> {
    try {
      await this.deps.autoUpdater.checkForUpdates();
    } catch (error) {
      this.deps.onError(error, { source: 'auto-updater.check' });
    }
  }
}
