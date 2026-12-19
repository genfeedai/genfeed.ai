import type { DesktopSessionService } from './session.service';
import type { IDesktopSession } from './session-record.util';

/** Well inside the server's 7-day window, so a running app never expires. */
export const SESSION_REFRESH_INTERVAL_MS = 6 * 60 * 60 * 1_000;
/** While the API cannot confirm the login (offline, outage). */
export const SESSION_RETRY_INTERVAL_MS = 60_000;

interface DesktopPowerEvents {
  off(event: 'resume', listener: () => void): unknown;
  on(event: 'resume', listener: () => void): unknown;
}

interface DesktopSessionRefreshOptions {
  log: (level: 'error' | 'info', message: string) => void;
  /** The API confirmed a login it could not confirm before. */
  onRecovered: (session: IDesktopSession) => Promise<void>;
  /** The API rejected the stored login, which has been removed. */
  onSignedOut: () => Promise<void>;
  powerEvents: DesktopPowerEvents;
  sessionService: Pick<
    DesktopSessionService,
    'getSession' | 'hasUnconfirmedSession' | 'validateStoredSession'
  >;
}

/** Keeps the stored login renewed while the app runs, and after sleep. */
export class DesktopSessionRefreshService {
  private activeCheck: Promise<void> | null = null;
  private isDisposed = false;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly options: DesktopSessionRefreshOptions) {}

  start(): void {
    this.options.powerEvents.on('resume', this.handleResume);
    this.scheduleNext();
  }

  dispose(): void {
    this.isDisposed = true;
    this.options.powerEvents.off('resume', this.handleResume);
    this.clearTimer();
  }

  private readonly handleResume = (): void => {
    void this.refresh();
  };

  private clearTimer(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private scheduleNext(): void {
    this.clearTimer();
    if (this.isDisposed) return;

    this.timer = setTimeout(
      () => void this.refresh(),
      this.options.sessionService.hasUnconfirmedSession
        ? SESSION_RETRY_INTERVAL_MS
        : SESSION_REFRESH_INTERVAL_MS,
    );
    this.timer.unref?.();
  }

  /** Checks the login now; a check already running is shared. */
  refresh(): Promise<void> {
    this.activeCheck ??= this.check().finally(() => {
      this.activeCheck = null;
      this.scheduleNext();
    });
    return this.activeCheck;
  }

  private async check(): Promise<void> {
    const { log, onRecovered, onSignedOut, sessionService } = this.options;

    if (!sessionService.getSession()) return;

    try {
      const wasUnconfirmed = sessionService.hasUnconfirmedSession;
      const session = await sessionService.validateStoredSession();

      if (this.isDisposed) return;
      if (!session) {
        await onSignedOut();
      } else if (wasUnconfirmed && !sessionService.hasUnconfirmedSession) {
        await onRecovered(session);
      }
    } catch (error) {
      log(
        'error',
        `desktop login check failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
