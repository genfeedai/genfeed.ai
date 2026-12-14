import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  DesktopTraySyncStatus,
  IDesktopTrayStatus,
} from '@genfeedai/contracts/desktop';
import type { BrowserWindow } from 'electron';
import { app, Menu, nativeImage, Tray } from 'electron';

const mainDir = path.dirname(fileURLToPath(import.meta.url));

const SYNC_STATUS_LABELS: Readonly<Record<DesktopTraySyncStatus, string>> = {
  connected: 'Connected',
  offline: 'Offline',
  reconnecting: 'Reconnecting',
};

function normalizePendingCount(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  return Math.floor(value);
}

function buildTooltip(pendingApprovalsCount: number): string {
  if (pendingApprovalsCount <= 0) {
    return 'Genfeed Desktop';
  }
  const noun = pendingApprovalsCount === 1 ? 'approval' : 'approvals';
  return `Genfeed Desktop — ${pendingApprovalsCount} pending ${noun}`;
}

export class DesktopTrayService {
  private tray: Tray | null = null;
  private mainWindow: BrowserWindow | null = null;
  private onQuickGenerate: (() => void) | null = null;
  private onOpenApprovals: ((href: string | null) => void) | null = null;
  private status: {
    approvalsHref: string | null;
    pendingApprovalsCount: number;
    syncStatus: DesktopTraySyncStatus;
  } = {
    approvalsHref: null,
    pendingApprovalsCount: 0,
    syncStatus: 'offline',
  };

  initialize(
    mainWindow: BrowserWindow,
    onQuickGenerate: () => void,
    onOpenApprovals?: (href: string | null) => void,
  ): void {
    this.mainWindow = mainWindow;
    this.onQuickGenerate = onQuickGenerate;
    this.onOpenApprovals = onOpenApprovals ?? null;

    const iconPath = path.join(mainDir, 'assets', 'tray-icon.png');
    const trayIcon = nativeImage.createFromPath(iconPath);

    if (process.platform === 'darwin') {
      trayIcon.setTemplateImage(true);
    }

    this.tray = new Tray(trayIcon);
    this.refreshPresentation();

    this.tray.on('click', () => {
      mainWindow.show();
      mainWindow.focus();
    });
  }

  updateStatus(patch: Partial<IDesktopTrayStatus>): void {
    this.status = {
      approvalsHref:
        patch.approvalsHref !== undefined
          ? (patch.approvalsHref ?? null)
          : this.status.approvalsHref,
      pendingApprovalsCount:
        patch.pendingApprovalsCount !== undefined
          ? normalizePendingCount(patch.pendingApprovalsCount)
          : this.status.pendingApprovalsCount,
      syncStatus: patch.syncStatus ?? this.status.syncStatus,
    };
    this.refreshPresentation();
  }

  private refreshPresentation(): void {
    if (!this.tray || !this.mainWindow) {
      return;
    }

    const { approvalsHref, pendingApprovalsCount, syncStatus } = this.status;
    const mainWindow = this.mainWindow;
    const openApprovalsLabel =
      pendingApprovalsCount > 0
        ? `Open Approvals (${pendingApprovalsCount})`
        : 'Open Approvals';

    this.tray.setToolTip(buildTooltip(pendingApprovalsCount));
    if (
      process.platform === 'darwin' &&
      typeof this.tray.setTitle === 'function'
    ) {
      this.tray.setTitle(
        pendingApprovalsCount > 0 ? String(pendingApprovalsCount) : '',
      );
    }

    const contextMenu = Menu.buildFromTemplate([
      {
        click: () => {
          mainWindow.show();
          mainWindow.focus();
        },
        label: 'Open Genfeed',
      },
      {
        click: () => {
          mainWindow.show();
          mainWindow.focus();
          this.onOpenApprovals?.(approvalsHref);
        },
        label: openApprovalsLabel,
      },
      {
        click: () => {
          mainWindow.show();
          mainWindow.focus();
          this.onQuickGenerate?.();
        },
        label: 'Quick Generate',
      },
      { type: 'separator' },
      {
        enabled: false,
        label: `Pending Approvals: ${pendingApprovalsCount}`,
      },
      {
        enabled: false,
        label: `Sync Status: ${SYNC_STATUS_LABELS[syncStatus]}`,
      },
      { type: 'separator' },
      {
        click: () => {
          app.quit();
        },
        label: 'Quit Genfeed',
        role: 'quit',
      },
    ]);

    this.tray.setContextMenu(contextMenu);
  }

  destroy(): void {
    this.tray?.destroy();
    this.tray = null;
    this.mainWindow = null;
    this.onQuickGenerate = null;
    this.onOpenApprovals = null;
  }
}
