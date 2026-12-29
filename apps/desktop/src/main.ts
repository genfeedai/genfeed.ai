import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { AgentPermissionDecision } from '@genfeedai/contracts/constants/agent-device.constant';
import { isRecord } from '@genfeedai/contracts/constants/type-guards.constant';
import type {
  DesktopCreativeDecisionStatus,
  DesktopRemoteSessionScope,
  IDesktopBootstrap,
  IDesktopCreativeDecisionAnswerRequest,
  IDesktopDataResult,
  IDesktopDataService,
  IDesktopGenerationOptions,
  IDesktopLocalDelegateTaskRequest,
  IDesktopLocalThreadForkRequest,
  IDesktopLoginItemSettings,
  IDesktopNotificationOptions,
  IDesktopRuntimeContext,
  IDesktopSelfHostedServerConfig,
  IDesktopServerSelection,
  IDesktopTerminalCreateOptions,
  IDesktopTrayStatus,
  IDesktopWindowChromeState,
  IDesktopWorkspaceState,
} from '@genfeedai/contracts/desktop';
import {
  DESKTOP_APP_PROTOCOL_SCHEME,
  DESKTOP_IPC_CHANNELS,
  parseDesktopThreadLink,
} from '@genfeedai/contracts/desktop';
import { LocalControlPlaneServer } from '@genfeedai/local-server';
import {
  app,
  BrowserWindow,
  dialog,
  session as electronSession,
  type IpcMainInvokeEvent,
  ipcMain,
  Notification,
  nativeTheme,
  powerMonitor,
  shell,
} from 'electron';
import { DesktopAppShellService } from './main/app-shell.service';
import {
  createDesktopRuntimeEnvSyncResponder,
  DESKTOP_RUNTIME_ENV_SYNC_CHANNEL,
  runDesktopColdBootSequence,
} from './main/boot-runtime-env.util';
import {
  buildDesktopFailureScreenUrl,
  buildDesktopLoadingScreenUrl,
  getDesktopBootBackground,
} from './main/boot-screen';
import { DesktopBrowserLoginImportService } from './main/browser/browser-login-import.service';
import { DesktopBrowserService } from './main/browser/desktop-browser.service';
import { DesktopCliAgentRuntimeService } from './main/cli-agent-runtime.service';
import { DesktopCloudService } from './main/cloud.service';
import {
  describeForLog,
  toMemberFacingError,
} from './main/cloud-failure-message.util';
import { DesktopConfigService } from './main/config.service';
import { DesktopDeviceService } from './main/desktop-device.service';
import { DesktopRemoteControlService } from './main/desktop-remote-control.service';
import type { DesktopPermissionQuestion } from './main/desktop-remote-permissions';
import { completeDesktopSignIn } from './main/desktop-sign-in.util';
import { detectDesktopEditingTools } from './main/editing-tools.util';
import { buildExternalAppUrl } from './main/external-url.util';
import { detectDesktopLocalTools } from './main/local-tools.util';
import { DesktopLogService } from './main/log.service';
import { DesktopLoginItemService } from './main/login-item.service';
import { buildDesktopMenu } from './main/menu.service';
import {
  createDesktopProcessExceptionHandler,
  DESKTOP_PROCESS_EXCEPTION_SOURCE,
} from './main/process-exceptions.util';
import {
  assertDesktopRuntimeAvailable,
  assertDesktopServerSwitchAvailable,
  commitDesktopRuntimeSwitch,
  createDesktopRuntimeContext,
} from './main/runtime-context.util';
import {
  decryptCredential,
  encryptCredential,
} from './main/secure-storage.util';
import {
  DesktopServerService,
  type DesktopValueCipher,
} from './main/server.service';
import {
  type DesktopAuthCallbackResult,
  DesktopSessionService,
} from './main/session.service';
import type { IDesktopSession } from './main/session-record.util';
import { DesktopSessionRefreshService } from './main/session-refresh.service';
import { DesktopShortcutsService } from './main/shortcuts.service';
import { DesktopStoreService } from './main/store.service';
import { StudioDelegationRunnerService } from './main/studio-delegation-runner.service';
import { resolveStudioDatabasePath } from './main/studio-storage-path.util';
import { DesktopTelemetryService } from './main/telemetry.service';
import { DesktopTerminalService } from './main/terminal.service';
import { DesktopTrayService } from './main/tray.service';
import { DesktopUpdaterService } from './main/updater.service';
import type { DesktopWindowClosePolicy } from './main/window-lifecycle.util';
import {
  DESKTOP_WINDOW_CLOSE_POLICY,
  handleDesktopWindowClose,
  handleDesktopWindowClosed,
} from './main/window-lifecycle.util';
import {
  DesktopWorkspaceService,
  parseDesktopWorkspaceContext,
} from './main/workspace.service';
import {
  resolveWorkspaceAgentFolder,
  resolveWorkspaceAgentPath,
} from './main/workspace-agent.util';
import { DesktopWorkspaceAgentApprovalService } from './main/workspace-agent-approval.service';

const configService = new DesktopConfigService();
// Re-resolved at startup once the in-app server selection can be read.
let environment = configService.getEnvironment();
const mainDir = path.dirname(fileURLToPath(import.meta.url));
const UPDATER_INITIAL_CHECK_DELAY_MS = 20_000;

let mainWindow: BrowserWindow | null = null;
let updaterService: DesktopUpdaterService | null = null;
let updaterInitTimer: ReturnType<typeof setTimeout> | null = null;
let bootstrapCache: IDesktopBootstrap | null = null;
let desktopStore: DesktopStoreService;
let loginItemService: DesktopLoginItemService;
let sessionService: DesktopSessionService;
let sessionRefreshService: DesktopSessionRefreshService | null = null;
const terminalService = new DesktopTerminalService(() => {
  const token = sessionService?.getSession()?.token;
  return token
    ? { GENFEED_API_KEY: token, GENFEED_API_URL: environment.apiEndpoint }
    : null;
});
let isLocalTerminalApproved = false;
let localControlPlaneServer: LocalControlPlaneServer | null = null;
let cliAgentRuntimeService: DesktopCliAgentRuntimeService | null = null;
let deviceService: DesktopDeviceService | null = null;
let remoteControlService: DesktopRemoteControlService | null = null;
const browserService = new DesktopBrowserService({
  getAccountKey: () => {
    const userId = sessionService?.getSession()?.userId;
    return userId ? `${environment.serverId}:${userId}` : null;
  },
  getWindow: () => mainWindow,
  importer: new DesktopBrowserLoginImportService(),
  onStateChanged: (state) => {
    mainWindow?.webContents.send(
      DESKTOP_IPC_CHANNELS.browserStateChanged,
      state,
    );
  },
  requestApproval: (request) =>
    cliAgentRuntimeService?.requestBrowserApproval(request) ??
    Promise.resolve(false),
});
let studioDelegationRunner: StudioDelegationRunnerService | null = null;
let workspaceAgentApprovals: DesktopWorkspaceAgentApprovalService | null = null;
let serverService: DesktopServerService;
let workspaceService: DesktopWorkspaceService;
let cloudService: DesktopCloudService;
let appShellService: DesktopAppShellService;
const runtimeContextId = randomUUID();
let runtimeContextRevision = 0;
let runtimeContextStatus: IDesktopRuntimeContext['status'] = 'ready';
let isDesktopServerSwitchPending = false;
let runtimeContextCache: IDesktopRuntimeContext | null = null;

function getRuntimeContext(): IDesktopRuntimeContext {
  runtimeContextCache ??= createDesktopRuntimeContext({
    environment,
    runtimeId: runtimeContextId,
    revision: runtimeContextRevision,
    status: runtimeContextStatus,
    hasSession: Boolean(sessionService?.getSession()),
  });
  return runtimeContextCache;
}

function emitRuntimeContext(): void {
  runtimeContextRevision += 1;
  runtimeContextCache = null;
  mainWindow?.webContents.send(
    DESKTOP_IPC_CHANNELS.runtimeContextChanged,
    getRuntimeContext(),
  );
}

let logService: DesktopLogService | null = null;
const writeLog = (level: 'error' | 'info', message: string): void => {
  logService?.write(level, message);
};

const telemetryService = new DesktopTelemetryService(environment);

const trayService = new DesktopTrayService();
const shortcutsService = new DesktopShortcutsService();

/** Centres the 12px traffic lights in the shell's 40px topbar band. */
const MAC_TRAFFIC_LIGHT_POSITION = { x: 14, y: 18 }; // (48px row - 12px light) / 2

const EXTERNAL_NAVIGATION_HOSTS = new Set([
  'app.genfeed.ai',
  'genfeed.ai',
  'www.genfeed.ai',
  new URL(environment.authEndpoint).hostname,
]);
const ALLOWED_PERMISSIONS = new Set([
  'clipboard-sanitized-write',
  'notifications',
]);

let isQuitting = false;
let windowClosePolicy: DesktopWindowClosePolicy =
  DESKTOP_WINDOW_CLOSE_POLICY.HIDE_ON_CLOSE;
const isSmokeTest =
  process.argv.includes('--smoke-test') ||
  process.env.GENFEED_DESKTOP_SMOKE_TEST === '1';
const isVisualQa =
  process.argv.includes('--visual-qa') ||
  process.env.GENFEED_DESKTOP_VISUAL_QA === '1';
const smokeUserDataDir =
  isSmokeTest || isVisualQa
    ? fs.mkdtempSync(path.join(os.tmpdir(), 'genfeed-desktop-smoke-'))
    : null;

if (smokeUserDataDir) {
  app.setPath('userData', smokeUserDataDir);
}

/**
 * Server selection is stored with the same OS-backed encryption as sessions,
 * and is not stored at all when there is no keychain unless the plaintext
 * opt-in is set.
 */
const desktopValueCipher: DesktopValueCipher = {
  decrypt: decryptCredential,
  encrypt: encryptCredential,
};

const emitQuickGenerate = (): void => {
  mainWindow?.webContents.send(DESKTOP_IPC_CHANNELS.quickGenerate);
};

const emitOpenRoute = (href: string): void => {
  if (!href.startsWith('/') || href.startsWith('//')) {
    return;
  }
  mainWindow?.webContents.send(DESKTOP_IPC_CHANNELS.openRoute, href);
};

const emitSession = async (): Promise<void> => {
  const session = sessionService.getSession();
  // Studio data is partitioned per server + account. Follow sign-in, sign-out
  // and account switches so one account never reads another's runs.
  const didSwitch = localControlPlaneServer?.switchStorage(
    resolveStudioDatabasePath({
      serverId: environment.serverId,
      userDataPath: app.getPath('userData'),
      userId: session?.userId,
    }),
  );
  if (didSwitch) {
    cliAgentRuntimeService?.dispose();
    browserService.close();
  }
  if (!session) await deviceService?.handleSignedOut();
  void remoteControlService?.sync();
  telemetryService.setUser(session);
  if (!session) {
    trayService.updateStatus({
      approvalsHref: null,
      pendingApprovalsCount: 0,
      syncStatus: 'offline',
    });
  }
  emitRuntimeContext();
  // The API key is a main-process credential and never crosses into the page.
  mainWindow?.webContents.send(DESKTOP_IPC_CHANNELS.authChanged, null);
};

const emitBootstrap = async (): Promise<void> => {
  bootstrapCache = null;
  emitRuntimeContext();
  mainWindow?.webContents.send(
    DESKTOP_IPC_CHANNELS.bootstrapChanged,
    getBootstrap(),
  );
};

const getBootstrap = (): IDesktopBootstrap => {
  bootstrapCache ??= {
    environment: sessionService.getEnvironment(),
    preferences: {
      nativeNotificationsEnabled: Notification.isSupported(),
    },
  };
  return bootstrapCache;
};

const runDataService = async <T>(
  callback: (service: IDesktopDataService) => Promise<IDesktopDataResult<T>>,
): Promise<T> => {
  assertDesktopRuntimeAvailable(runtimeContextStatus);
  const result = await callback(cloudService);
  return result.data;
};

const acquiredSingleInstanceLock = app.requestSingleInstanceLock();

if (!acquiredSingleInstanceLock) {
  app.quit();
}

const getAllowedExternalUrl = (rawUrl: string): URL | null => {
  try {
    const url = new URL(rawUrl);
    // A self-hosted server on this machine or LAN may serve its sign-in page
    // over HTTP; only that exact configured origin is exempt from HTTPS.
    const isConfiguredAuthOrigin =
      url.origin === new URL(environment.authEndpoint).origin;

    if (
      url.password ||
      (url.protocol !== 'https:' &&
        !(url.protocol === 'http:' && isConfiguredAuthOrigin)) ||
      url.username ||
      !EXTERNAL_NAVIGATION_HOSTS.has(url.hostname)
    ) {
      return null;
    }

    return url;
  } catch {
    return null;
  }
};

const openAllowedExternalUrl = (rawUrl: string): boolean => {
  const url = getAllowedExternalUrl(rawUrl);

  if (!url) {
    return false;
  }

  void shell.openExternal(url.toString());
  return true;
};

const openValidatedExternalUrl = async (rawUrl: string): Promise<void> => {
  const url = getAllowedExternalUrl(rawUrl);

  if (!url) {
    throw new Error('Desktop refused to open an untrusted external URL.');
  }

  await shell.openExternal(url.toString());
};

const getActiveAppOrigin = (): string | null => {
  if (!appShellService) {
    return null;
  }

  try {
    return appShellService.appOrigin;
  } catch {
    return null;
  }
};

const isShellOrigin = (rawUrl: string): boolean => {
  const activeOrigin = getActiveAppOrigin();
  if (!activeOrigin) {
    return false;
  }

  try {
    return new URL(rawUrl).origin === activeOrigin;
  } catch {
    return false;
  }
};

const registerRuntimeEnvSyncHandler = (): void => {
  ipcMain.removeAllListeners(DESKTOP_RUNTIME_ENV_SYNC_CHANNEL);
  ipcMain.on(
    DESKTOP_RUNTIME_ENV_SYNC_CHANNEL,
    createDesktopRuntimeEnvSyncResponder({
      getAppOrigin: getActiveAppOrigin,
      getWsEndpoint: () => environment.wsEndpoint,
      isShellOrigin,
    }),
  );
};

const assertTrustedIpcSender = (event: IpcMainInvokeEvent): void => {
  const senderFrame = event.senderFrame;

  if (
    !senderFrame ||
    senderFrame !== event.sender.mainFrame ||
    !isShellOrigin(senderFrame.url)
  ) {
    throw new Error('Desktop IPC rejected an untrusted sender.');
  }
};

const registerPrivilegedIpcHandler = <TArguments extends unknown[], TResult>(
  channel: string,
  handler: (
    event: IpcMainInvokeEvent,
    ...args: TArguments
  ) => Promise<TResult> | TResult,
): void => {
  ipcMain.handle(channel, (event, ...args: unknown[]) => {
    assertTrustedIpcSender(event);
    return handler(event, ...(args as TArguments));
  });
};

const waitForCanonicalAppReady = async (
  window: BrowserWindow,
  timeoutMs = 15_000,
): Promise<void> => {
  await window.webContents.executeJavaScript(`
    new Promise((resolve, reject) => {
      const isBridgeReady = () =>
        typeof window.genfeedDesktop?.auth?.login === 'function';
      const isAppReady = () =>
        document.readyState === 'complete' && Boolean(document.body);

      if (isAppReady()) {
        if (isBridgeReady()) {
          resolve(true);
          return;
        }
        reject(new Error('Timed out waiting for the hosted app and desktop bridge.'));
        return;
      }

      let settled = false;
      const cleanup = () => {
        clearTimeout(timer);
        window.removeEventListener('load', onReady);
        document.removeEventListener('readystatechange', onReady);
      };
      const onReady = () => {
        if (settled || !isAppReady()) {
          return;
        }
        settled = true;
        cleanup();
        if (isBridgeReady()) {
          resolve(true);
        } else {
          reject(new Error('Timed out waiting for the hosted app and desktop bridge.'));
        }
      };
      const timer = setTimeout(() => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        reject(new Error('Timed out waiting for the hosted app and desktop bridge.'));
      }, ${String(timeoutMs)});

      window.addEventListener('load', onReady);
      document.addEventListener('readystatechange', onReady);
    });
  `);
};

const loadCanonicalApp = async (
  window: BrowserWindow,
  targetUrl: string,
): Promise<void> => {
  const didFinishLoad = new Promise<void>((resolve, reject) => {
    const handleFinished = (): void => {
      window.webContents.off('did-fail-load', handleFailed);
      resolve();
    };
    const handleFailed = (
      _event: unknown,
      errorCode: number,
      errorDescription: string,
    ): void => {
      window.webContents.off('did-finish-load', handleFinished);
      reject(
        new Error(
          `Canonical app failed to load (${String(errorCode)}): ${errorDescription}`,
        ),
      );
    };

    window.webContents.once('did-fail-load', handleFailed);
    window.webContents.once('did-finish-load', handleFinished);
  });

  await Promise.all([window.loadURL(targetUrl), didFinishLoad]);
  await waitForCanonicalAppReady(window);
};

const configureSessionPermissions = (): void => {
  const isAllowedPermission = (
    permission: string,
    requestingOrigin: string,
  ): boolean =>
    ALLOWED_PERMISSIONS.has(permission) && isShellOrigin(requestingOrigin);

  // The product only needs notification delivery and sanitized clipboard writes.
  // Camera, microphone, geolocation, MIDI, USB, and all other grants stay denied.
  electronSession.defaultSession.setPermissionRequestHandler(
    (_webContents, permission, callback, details) => {
      callback(isAllowedPermission(permission, details.requestingUrl));
    },
  );
  electronSession.defaultSession.setPermissionCheckHandler(
    (_webContents, permission, requestingOrigin) =>
      isAllowedPermission(permission, requestingOrigin),
  );
};

const attachMainWindowLifecycle = (window: BrowserWindow): void => {
  window.on('close', (event) => {
    handleDesktopWindowClose(windowClosePolicy, event, {
      hide: () => {
        mainWindow?.hide();
      },
      isQuitting: () => isQuitting,
    });
  });

  window.on('closed', () => {
    handleDesktopWindowClosed(windowClosePolicy, {
      isQuitting: () => isQuitting,
      onClosed: () => {
        mainWindow = null;
      },
      quit: () => {
        app.exit(1);
      },
    });
  });
};

const openBootWindow = async (): Promise<void> => {
  const activeOrigin = getActiveAppOrigin();
  const additionalArguments = activeOrigin
    ? [
        `--genfeed-app-origin=${activeOrigin}`,
        `--genfeed-ws-endpoint=${environment.wsEndpoint}`,
      ]
    : [];

  mainWindow = new BrowserWindow({
    backgroundColor: getDesktopBootBackground(
      nativeTheme.shouldUseDarkColors ? 'dark' : 'light',
    ),
    height: 980,
    minHeight: 780,
    minWidth: 1280,
    show: false,
    title: 'Genfeed',
    // macOS: the renderer's topbar is the titlebar. The traffic lights sit
    // centred in its first 40px band; the shell leaves room for them.
    titleBarStyle: process.platform === 'darwin' ? 'hidden' : 'default',
    trafficLightPosition: MAC_TRAFFIC_LIGHT_POSITION,
    webPreferences: {
      additionalArguments,
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(mainDir, 'preload.cjs'),
      sandbox: true,
    },
    width: 1560,
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  const emitWindowChrome = (): void => {
    mainWindow?.webContents.send(
      DESKTOP_IPC_CHANNELS.windowChromeChanged,
      getWindowChromeState(),
    );
  };
  mainWindow.on('enter-full-screen', emitWindowChrome);
  mainWindow.on('leave-full-screen', emitWindowChrome);

  const guardNavigation = (
    event: { preventDefault(): void },
    targetUrl: string,
  ): void => {
    if (isShellOrigin(targetUrl)) {
      return;
    }

    event.preventDefault();
    openAllowedExternalUrl(targetUrl);
  };

  mainWindow.webContents.on('will-navigate', guardNavigation);
  mainWindow.webContents.on('will-redirect', guardNavigation);
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    openAllowedExternalUrl(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('before-input-event', (_event, input) => {
    if (input.type !== 'keyDown') {
      return;
    }

    const key = input.key?.toLowerCase();
    const isMacToggle =
      process.platform === 'darwin' && input.meta && input.alt && key === 'i';
    const isWinToggle =
      process.platform !== 'darwin' &&
      input.control &&
      input.shift &&
      key === 'i';

    if (isMacToggle || isWinToggle) {
      mainWindow?.webContents.toggleDevTools();
    }
  });

  mainWindow.webContents.on('did-fail-load', () => {
    telemetryService.captureException(new Error('Renderer failed to load'), {
      surface: 'renderer',
    });
    if (isSmokeTest) {
      app.exit(1);
    }
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    terminalService.killAll();
    telemetryService.captureException(
      new Error(`Renderer process exited: ${details.reason}`),
      {
        exitCode: details.exitCode,
        reason: details.reason,
      },
    );
    if (isSmokeTest) {
      process.stderr.write(
        `[desktop] smoke readiness failed: renderer exited (${details.reason}).\n`,
      );
      app.exit(1);
    }
  });

  mainWindow.webContents.on(
    'did-start-navigation',
    (_event, _url, isInPlace, isMainFrame) => {
      if (isMainFrame && !isInPlace) {
        terminalService.killAll();
      }
    },
  );

  attachMainWindowLifecycle(mainWindow);
  buildDesktopMenu(mainWindow);

  await mainWindow.loadURL(buildDesktopLoadingScreenUrl());
};

const showAppLoadFailure = async (error: unknown): Promise<void> => {
  const errorText =
    error instanceof Error ? error.stack || error.message : String(error);
  process.stderr.write(`[desktop] app shell boot failed: ${errorText}\n`);
  telemetryService.captureException(error, { surface: 'app-shell' });
  logService?.error(`app shell boot failed: ${errorText}`);

  if (isSmokeTest) {
    app.exit(1);
    return;
  }

  await mainWindow?.loadURL(buildDesktopFailureScreenUrl());
};

const loadAppIntoMainWindow = async (): Promise<void> => {
  if (!mainWindow || mainWindow.isDestroyed()) {
    await openBootWindow();
  }

  if (!mainWindow) {
    throw new Error('Desktop main window is unavailable.');
  }

  const isDev = !app.isPackaged;
  appShellService.registerAuthHeaders(mainWindow);

  if (!isSmokeTest && !isVisualQa) {
    trayService.destroy();
    trayService.initialize(mainWindow, emitQuickGenerate, (href) => {
      emitOpenRoute(href ?? APP_ROUTES.PUBLISHING.APPROVALS);
    });
    shortcutsService.unregister();
    shortcutsService.register(mainWindow, emitQuickGenerate);
  }

  try {
    await loadCanonicalApp(
      mainWindow,
      appShellService.buildInitialUrl(sessionService.getSession()),
    );

    if (isDev && !isSmokeTest) {
      mainWindow.webContents.openDevTools({ mode: 'detach' });
    }

    if (isSmokeTest) {
      process.stdout.write(
        '[desktop] smoke readiness confirmed: canonical shell rendered.\n',
      );
      app.exit(0);
      return;
    }
  } catch (error) {
    await showAppLoadFailure(error);
  }
};

const createWindow = async (): Promise<void> => {
  await openBootWindow();
  await loadAppIntoMainWindow();
};

const showDesktopStartupFailure = async (error: unknown): Promise<void> => {
  const errorText =
    error instanceof Error ? error.stack || error.message : String(error);
  process.stderr.write(`[desktop] startup failed: ${errorText}\n`);
  logService?.error(`startup failed: ${errorText}`);
  telemetryService.captureException(error, { surface: 'startup' });
  windowClosePolicy = DESKTOP_WINDOW_CLOSE_POLICY.QUIT_ON_CLOSE;

  if (isSmokeTest) {
    app.exit(1);
    return;
  }

  try {
    if (!mainWindow) {
      mainWindow = new BrowserWindow({
        backgroundColor: getDesktopBootBackground(
          nativeTheme.shouldUseDarkColors ? 'dark' : 'light',
        ),
        height: 720,
        minHeight: 560,
        minWidth: 860,
        show: false,
        title: 'Genfeed',
        titleBarStyle:
          process.platform === 'darwin' ? 'hiddenInset' : 'default',
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
        width: 1080,
      });

      attachMainWindowLifecycle(mainWindow);
    }

    await mainWindow.loadURL(buildDesktopFailureScreenUrl());
    mainWindow.show();
    mainWindow.focus();
  } catch (failureScreenError) {
    process.stderr.write(
      `[desktop] failure screen could not open: ${failureScreenError instanceof Error ? failureScreenError.stack || failureScreenError.message : String(failureScreenError)}\n`,
    );
    app.exit(1);
  }
};

const waitForVisualQaPaint = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 1_000));
};

const captureVisualQaScreenshot = async (
  outputDirectory: string,
  filename: string,
  expectedState: string,
  predicate: string,
): Promise<void> => {
  if (!mainWindow) {
    throw new Error('Desktop visual QA window is unavailable.');
  }

  await waitForVisualQaPaint();
  const hasExpectedState =
    await mainWindow.webContents.executeJavaScript(predicate);
  if (!hasExpectedState) {
    throw new Error(
      `Desktop visual QA state "${expectedState}" was not visible for ${filename}.`,
    );
  }
  const image = await mainWindow.webContents.capturePage();
  fs.mkdirSync(outputDirectory, { recursive: true });
  fs.writeFileSync(path.join(outputDirectory, filename), image.toPNG());
};

const loadVisualQaRoute = async (pathname: string): Promise<void> => {
  if (!mainWindow) {
    throw new Error('Desktop visual QA window is unavailable.');
  }

  await loadCanonicalApp(
    mainWindow,
    new URL(pathname, appShellService.appOrigin).toString(),
  );
};

const isVisualQaSession = (value: unknown): value is IDesktopSession => {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const candidate = value as Record<string, unknown>;
  const sessionCookie = candidate.sessionCookie;

  if (typeof sessionCookie !== 'object' || sessionCookie === null) {
    return false;
  }

  const cookie = sessionCookie as Record<string, unknown>;

  return (
    typeof candidate.issuedAt === 'string' &&
    Number.isFinite(Date.parse(candidate.issuedAt)) &&
    typeof candidate.token === 'string' &&
    candidate.token.startsWith('gf_') &&
    (candidate.userEmail === undefined ||
      typeof candidate.userEmail === 'string') &&
    typeof candidate.userId === 'string' &&
    (candidate.userName === undefined ||
      typeof candidate.userName === 'string') &&
    (cookie.cookieName === 'better-auth.session_token' ||
      cookie.cookieName === '__Secure-better-auth.session_token') &&
    typeof cookie.cookieValue === 'string' &&
    cookie.cookieValue.length > 0 &&
    typeof cookie.expiresAt === 'string' &&
    Number.isFinite(Date.parse(cookie.expiresAt)) &&
    typeof cookie.httpOnly === 'boolean' &&
    cookie.path === '/' &&
    (cookie.sameSite === 'lax' ||
      cookie.sameSite === 'none' ||
      cookie.sameSite === 'strict') &&
    typeof cookie.secure === 'boolean'
  );
};

const getVisualQaSession = (): IDesktopSession => {
  const rawSession = process.env.GENFEED_DESKTOP_VISUAL_QA_SESSION;

  if (!rawSession) {
    throw new Error(
      'GENFEED_DESKTOP_VISUAL_QA_SESSION is required for authenticated visual QA states.',
    );
  }

  const session = JSON.parse(rawSession) as unknown;

  if (!isVisualQaSession(session)) {
    throw new Error('GENFEED_DESKTOP_VISUAL_QA_SESSION is invalid.');
  }

  return session;
};

const captureVisualQa = async (): Promise<void> => {
  const outputDirectory = process.env.GENFEED_DESKTOP_VISUAL_QA_DIR;
  if (!outputDirectory || !mainWindow) {
    throw new Error('GENFEED_DESKTOP_VISUAL_QA_DIR is required.');
  }

  await sessionService.clearSession('visual QA', { revoke: false });
  await loadVisualQaRoute(APP_ROUTES.LOGIN);
  await captureVisualQaScreenshot(
    outputDirectory,
    'desktop-login.png',
    'desktop login surface',
    `document.body?.innerText.includes('Sign in to Genfeed') === true`,
  );

  const visualQaSession = getVisualQaSession();
  await sessionService.setSession(visualQaSession);
  await emitSession();
  await loadVisualQaRoute('/');
  await captureVisualQaScreenshot(
    outputDirectory,
    'pkce-callback.png',
    'post-PKCE authenticated root',
    `location.pathname !== '/login' && document.body?.classList.contains('gf-desktop-shell') === true`,
  );

  await loadVisualQaRoute(
    process.env.GENFEED_DESKTOP_VISUAL_QA_AUTHENTICATED_ROUTE || '/home',
  );
  await captureVisualQaScreenshot(
    outputDirectory,
    'authenticated-route.png',
    'protected canonical route',
    `location.pathname !== '/login' && document.body?.classList.contains('gf-desktop-shell') === true`,
  );

  await sessionService.clearSession('visual QA', { revoke: false });
  await emitSession();
  await loadVisualQaRoute(APP_ROUTES.LOGIN);
  await captureVisualQaScreenshot(
    outputDirectory,
    'logout.png',
    'login surface after sign-out',
    `document.body?.innerText.includes('Sign in to Genfeed') === true`,
  );

  await sessionService.setSession(visualQaSession);
  sessionService = new DesktopSessionService(
    desktopStore,
    environment,
    appShellService.appOrigin,
    electronSession.defaultSession.cookies,
    writeLog,
  );
  const restoredSession = await sessionService.validateStoredSession();
  if (!restoredSession) {
    throw new Error(
      'Desktop visual QA could not restore the persisted session.',
    );
  }
  await emitSession();
  await loadVisualQaRoute('/home');
  await captureVisualQaScreenshot(
    outputDirectory,
    'restart-persistence.png',
    'protected route restored after restart',
    `location.pathname !== '/login' && document.body?.classList.contains('gf-desktop-shell') === true`,
  );

  // The API rejects a web session it does not know, as it does an expired one.
  await sessionService.setSession({
    ...restoredSession,
    sessionCookie: {
      ...restoredSession.sessionCookie,
      cookieValue: 'expired',
    },
  });
  if (await sessionService.validateStoredSession()) {
    throw new Error('Desktop visual QA kept a rejected session.');
  }
  await emitSession();
  await loadVisualQaRoute(APP_ROUTES.LOGIN);
  await captureVisualQaScreenshot(
    outputDirectory,
    'expired-credential-recovery.png',
    'login surface after credential expiry',
    `document.body?.innerText.includes('Sign in to Genfeed') === true`,
  );
};

const showSignedOut = async (): Promise<void> => {
  await emitSession();
  await emitBootstrap();
  if (mainWindow) {
    await loadCanonicalApp(
      mainWindow,
      new URL(APP_ROUTES.LOGIN, appShellService.appOrigin).toString(),
    );
  }
};

/** The page falls back to sign-in during an outage; reopen the app after it. */
const showRecoveredSession = async (
  session: IDesktopSession,
): Promise<void> => {
  await emitSession();
  if (
    mainWindow &&
    new URL(mainWindow.webContents.getURL()).pathname === APP_ROUTES.LOGIN
  ) {
    await loadCanonicalApp(
      mainWindow,
      appShellService.buildInitialUrl(session),
    );
  }
};

const handleAuthCallback = async (
  rawUrl: string,
): Promise<DesktopAuthCallbackResult> => {
  const result = await completeDesktopSignIn({
    exchange: () => sessionService.handleCallback(rawUrl),
    openApp: async (session, continuation) => {
      if (mainWindow) {
        // Reopen the page the completed sign-in started from (#6276).
        await loadCanonicalApp(
          mainWindow,
          appShellService.buildInitialUrl(session, continuation),
        );
      }
    },
    reportAppLoadFailure: showAppLoadFailure,
    reportProgress: (progress) => {
      mainWindow?.webContents.send(DESKTOP_IPC_CHANNELS.authProgress, progress);
    },
    syncSession: async () => {
      await emitSession();
      await emitBootstrap();
    },
  });

  if (!result.isOk) {
    telemetryService.captureException(new Error(result.error.message), {
      code: result.error.code,
      surface: 'auth-callback',
    });
  }
  if (Notification.isSupported()) {
    new Notification(
      result.isOk
        ? {
            body: result.session.userEmail || 'Authenticated successfully.',
            title: 'Genfeed',
          }
        : {
            body: result.error.message,
            title: 'Desktop authentication failed',
          },
    ).show();
  }
  return result;
};

/**
 * `genfeedai-desktop://thread/<id>` opens that agent thread (the web app's
 * "Open in Desktop" for a thread bound to a local CLI); every other link is
 * the sign-in callback.
 */
const handleDeepLink = async (rawUrl: string): Promise<void> => {
  const threadId = parseDesktopThreadLink(rawUrl);
  if (threadId === null) {
    await handleAuthCallback(rawUrl);
    return;
  }

  if (!mainWindow) {
    return;
  }

  await loadCanonicalApp(
    mainWindow,
    new URL(
      `${APP_ROUTES.AGENT.ROOT}/${encodeURIComponent(threadId)}`,
      appShellService.appOrigin,
    ).toString(),
  );
};

/** The browser is in front when it hands back; bring the shell forward. */
const focusMainWindow = (): void => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) {
      mainWindow.restore();
    }

    mainWindow.show();
    mainWindow.focus();
  }
};

const registerProtocolHandling = (): void => {
  app.setAsDefaultProtocolClient(DESKTOP_APP_PROTOCOL_SCHEME);

  app.on('open-url', (event: { preventDefault(): void }, url: string) => {
    event.preventDefault();
    focusMainWindow();
    void handleDeepLink(url);
  });
};

const getWindowChromeState = (): IDesktopWindowChromeState => ({
  isFullScreen: mainWindow?.isFullScreen() ?? false,
});

const registerIpcHandlers = (): void => {
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.appRuntimeContext,
    async () => getRuntimeContext(),
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.windowChromeState,
    async () => getWindowChromeState(),
  );
  registerPrivilegedIpcHandler(DESKTOP_IPC_CHANNELS.browserGetState, async () =>
    browserService.getState(),
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.browserNavigate,
    async (_event: unknown, address: unknown) =>
      browserService.navigate(address),
  );
  registerPrivilegedIpcHandler(DESKTOP_IPC_CHANNELS.browserGoBack, async () =>
    browserService.goBack(),
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.browserGoForward,
    async () => browserService.goForward(),
  );
  registerPrivilegedIpcHandler(DESKTOP_IPC_CHANNELS.browserReload, async () =>
    browserService.reload(),
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.browserSetBounds,
    async (_event: unknown, bounds: unknown) =>
      browserService.setBounds(bounds),
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.browserListImportSources,
    async () => browserService.listImportSources(),
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.browserImportLogins,
    async (_event: unknown, request: unknown) =>
      browserService.importLogins(request),
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.browserClearLogins,
    async () => {
      if (!(await askClearBrowserLogins())) return false;
      await browserService.clearLogins();
      return true;
    },
  );
  registerPrivilegedIpcHandler(DESKTOP_IPC_CHANNELS.appBootstrap, async () =>
    getBootstrap(),
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.appDetectLocalTools,
    async (_event: unknown, forceRefresh?: unknown) =>
      detectDesktopLocalTools({ forceRefresh: forceRefresh === true }),
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.appDetectEditingTools,
    async (_event: unknown, forceRefresh?: unknown) =>
      detectDesktopEditingTools({ forceRefresh: forceRefresh === true }),
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.appGetDiagnostics,
    async () => ({
      isPackaged: app.isPackaged,
      logPath: logService?.getPath() ?? '',
      platform: process.platform,
      releaseChannel: app.isPackaged ? 'production' : 'development',
      version: app.getVersion(),
    }),
  );
  registerPrivilegedIpcHandler(DESKTOP_IPC_CHANNELS.appRevealLogs, async () => {
    const logPath = logService?.getPath();
    if (!logPath) throw new Error('Desktop logs are unavailable.');
    shell.showItemInFolder(logPath);
  });
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.appOpenExternalPath,
    async (_event: unknown, pathname: string) => {
      await openValidatedExternalUrl(
        buildExternalAppUrl(pathname, environment.authEndpoint),
      );
    },
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.authGetSession,
    async () => null,
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.authLogin,
    async (_event: unknown, continuation: unknown) => {
      // Bound to this PKCE attempt; validated when its callback lands.
      await openValidatedExternalUrl(
        sessionService.getLoginUrl(
          typeof continuation === 'string' ? continuation : undefined,
        ),
      );
    },
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.authCompleteWithCode,
    async (_event: unknown, raw: unknown) => {
      if (typeof raw !== 'string') {
        throw new Error('Paste the sign-in code from the browser.');
      }

      const callbackUrl = sessionService.buildCallbackUrlFromPaste(raw);

      if (!callbackUrl) {
        throw new Error(
          'Sign-in expired. Click Sign in with Genfeed, then paste the new code from that browser tab.',
        );
      }

      const result = await handleAuthCallback(callbackUrl);

      if (!result.isOk) {
        throw new Error(result.error.message);
      }
    },
  );
  registerPrivilegedIpcHandler(DESKTOP_IPC_CHANNELS.authLogout, async () => {
    cliAgentRuntimeService?.dispose();
    await remoteControlService
      ?.turnOff()
      .catch(() => writeLog('error', 'Remote control shutdown unconfirmed.'));
    await sessionService.clearSession('the user signed out');
    await showSignedOut();
  });
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.cloudListProjects,
    async () => runDataService((service) => service.listProjects()),
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.cloudGenerateHooks,
    async (_event: unknown, topic: string, brandId?: string) =>
      runDataService((service) => service.generateHooks(topic, brandId)),
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.cloudGenerateContent,
    async (_event: unknown, params: IDesktopGenerationOptions) => {
      return runDataService((service) => service.generateContent(params));
    },
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.cloudGetTrends,
    async (_event: unknown, platform: string) =>
      runDataService((service) => service.getTrends(platform)),
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.cloudGetIngredients,
    async (_event: unknown, filter?: { limit?: number; platform?: string }) =>
      runDataService((service) => service.getIngredients(filter)),
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.cloudPublishPost,
    async (
      _event: unknown,
      params: { content: string; draftId?: string; platform: string },
    ) => runDataService((service) => service.publishPost(params)),
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.cloudGetAnalytics,
    async (_event: unknown, params: { days: number }) =>
      runDataService((service) => service.getAnalytics(params)),
  );
  registerPrivilegedIpcHandler(DESKTOP_IPC_CHANNELS.cloudListAgents, async () =>
    runDataService((service) => service.listAgents()),
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.cloudRunAgent,
    async (_event: unknown, agentId: string) =>
      runDataService((service) => service.runAgent(agentId)),
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.cloudListWorkflows,
    async () => runDataService((service) => service.listWorkflows()),
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.cloudRunWorkflow,
    async (_event: unknown, params: { batch?: boolean; workflowId: string }) =>
      runDataService((service) => service.runWorkflow(params)),
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.appGetLoginItemSettings,
    async () => loginItemService?.getSettings() ?? { openAtLogin: false },
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.appSetLoginItemSettings,
    async (_event: unknown, settings: IDesktopLoginItemSettings) =>
      loginItemService
        ? loginItemService.setSettings({
            openAtLogin: settings?.openAtLogin === true,
          })
        : { openAtLogin: false },
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.notify,
    async (
      _event: unknown,
      title: string,
      body: string,
      options?: IDesktopNotificationOptions,
    ) => {
      if (Notification.isSupported()) {
        const notification = new Notification({ body, title });
        notification.on('click', () => {
          mainWindow?.show();
          mainWindow?.focus();
          if (typeof options?.href === 'string') {
            emitOpenRoute(options.href);
          }
        });
        notification.show();
      }
    },
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.trayUpdateStatus,
    async (_event: unknown, status: IDesktopTrayStatus) => {
      if (status && typeof status === 'object') {
        trayService.updateStatus(status);
      }
    },
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.terminalCreate,
    async (event, options?: IDesktopTerminalCreateOptions) => {
      await confirmLocalTerminalAccess();
      return terminalService.createSession(
        options,
        (payload) => {
          if (!event.sender.isDestroyed()) {
            event.sender.send(DESKTOP_IPC_CHANNELS.terminalData, payload);
          }
        },
        (payload) => {
          if (!event.sender.isDestroyed()) {
            event.sender.send(DESKTOP_IPC_CHANNELS.terminalExit, payload);
          }
        },
      );
    },
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.terminalWrite,
    async (_event: unknown, sessionId: string, data: string) => {
      terminalService.writeSession(sessionId, data);
    },
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.terminalResize,
    async (_event: unknown, sessionId: string, cols: number, rows: number) => {
      terminalService.resizeSession(sessionId, cols, rows);
    },
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.terminalKill,
    async (_event: unknown, sessionId: string) => {
      terminalService.killSession(sessionId);
    },
  );

  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.agentRuntimeStartTurn,
    async (event, request: unknown) => {
      const handle = await requireCliAgentRuntime().startTurn(
        request,
        (payload) => {
          if (!event.sender.isDestroyed()) {
            event.sender.send(DESKTOP_IPC_CHANNELS.agentRuntimeEvent, payload);
          }
        },
      );
      const folder = isRecord(request) ? request.workspaceFolder : null;
      void remoteControlService
        ?.rememberFolder(
          handle.threadId,
          typeof folder === 'string' ? folder : null,
        )
        .catch(() => undefined);
      return handle;
    },
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.agentRemoteControlGetState,
    async () => remoteControlService?.getState() ?? { isOn: false },
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.agentRemoteControlSetOn,
    async (_event: unknown, isOn: unknown) =>
      remoteControlService?.setOn(isOn === true) ?? { isOn: false },
  );

  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.studioGetStatus,
    async () => localControlPlaneServer?.getStatus() ?? null,
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.studioListSpecialists,
    async () => localControlPlaneServer?.listSpecialists() ?? [],
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.studioListDelegations,
    async (_event, parentThreadId?: string) =>
      localControlPlaneServer?.listDelegations(parentThreadId) ?? [],
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.studioDelegateTask,
    async (_event, request: IDesktopLocalDelegateTaskRequest) => {
      if (!localControlPlaneServer) {
        throw new Error('The local control plane is still starting.');
      }
      return localControlPlaneServer.delegateTask(request);
    },
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.studioCancelDelegation,
    async (_event, taskId: string) =>
      localControlPlaneServer?.cancelDelegation(taskId) ?? null,
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.studioListDecisions,
    async (_event, status?: DesktopCreativeDecisionStatus) =>
      localControlPlaneServer?.listDecisions(status) ?? [],
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.studioAnswerDecision,
    async (_event, request: IDesktopCreativeDecisionAnswerRequest) =>
      localControlPlaneServer?.answerDecision(request) ?? null,
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.studioWithdrawDecision,
    async (_event, decisionId: string, reason?: string) =>
      localControlPlaneServer?.withdrawDecision(decisionId, reason) ?? null,
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.studioForkThread,
    async (_event, request: IDesktopLocalThreadForkRequest) => {
      if (!localControlPlaneServer) {
        throw new Error('The local control plane is still starting.');
      }
      try {
        return await localControlPlaneServer.forkThread(request);
      } catch (error) {
        writeLog('error', `thread fork failed: ${describeForLog(error)}`);
        throw toMemberFacingError(error);
      }
    },
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.studioGetThreadLineage,
    async (_event, threadId: string) => {
      if (!localControlPlaneServer) {
        throw new Error('The local control plane is still starting.');
      }
      return localControlPlaneServer.getThreadLineage(threadId);
    },
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.studioCreateRemotePairing,
    async (_event, scopes: DesktopRemoteSessionScope[]) => {
      if (!localControlPlaneServer) {
        throw new Error('The local control plane is still starting.');
      }
      return localControlPlaneServer.createRemotePairing(scopes);
    },
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.studioListRemoteSessions,
    async () => localControlPlaneServer?.listRemoteSessions() ?? [],
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.studioRevokeRemoteSession,
    async (_event, sessionId: string) =>
      localControlPlaneServer?.revokeRemoteSession(sessionId) ?? false,
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.agentRuntimeChooseWorkspaceFolder,
    async () => {
      const options = {
        buttons: ['Choose folder'],
        message: 'Choose the folder the agent works in',
        properties: ['openDirectory' as const, 'createDirectory' as const],
        title: 'Project folder',
      };
      const result = mainWindow
        ? await dialog.showOpenDialog(mainWindow, options)
        : await dialog.showOpenDialog(options);
      const [chosen] = result.filePaths;

      return result.canceled || !chosen
        ? null
        : resolveWorkspaceAgentFolder(chosen, {
            protectedDirs: [app.getPath('userData')],
          });
    },
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.agentRuntimeRevealWorkspacePath,
    async (_event: unknown, filePath: unknown) => {
      const approved = (await workspaceAgentApprovals?.list()) ?? [];
      const target = resolveWorkspaceAgentPath(filePath, approved);
      shell.showItemInFolder(target);
    },
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.agentRuntimeCancelTurn,
    async (_event: unknown, turnId: unknown) => {
      requireCliAgentRuntime().cancelTurn(turnId);
    },
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.agentRuntimeListCapabilities,
    async (_event: unknown, runtimeKey?: unknown, forceRefresh?: boolean) =>
      requireCliAgentRuntime().listCapabilities(
        runtimeKey,
        Boolean(forceRefresh),
      ),
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.agentRuntimeRespondPermission,
    async (_event: unknown, response: unknown) =>
      requireCliAgentRuntime().respondPermission(response),
  );

  registerWorkspaceIpcHandlers();

  registerPrivilegedIpcHandler(DESKTOP_IPC_CHANNELS.serverGetState, async () =>
    serverService.getState(),
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.serverValidate,
    async (_event: unknown, config: IDesktopSelfHostedServerConfig) =>
      serverService.validateSelfHosted(config),
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.serverSelect,
    async (_event: unknown, selection: IDesktopServerSelection) => {
      await switchDesktopServer(selection);
    },
  );
};

const emitWorkspaceState = (): IDesktopWorkspaceState => {
  const state = workspaceService.getState();
  mainWindow?.webContents.send(DESKTOP_IPC_CHANNELS.workspaceChanged, state);
  return state;
};

/** Native folder picker; the page cannot choose a path itself. */
const pickDirectory = async (
  title: string,
  defaultPath?: string,
): Promise<string | null> => {
  const options: Electron.OpenDialogOptions = {
    defaultPath,
    properties: ['openDirectory', 'createDirectory'],
    title,
  };
  const result = mainWindow
    ? await dialog.showOpenDialog(mainWindow, options)
    : await dialog.showOpenDialog(options);
  return result.canceled ? null : (result.filePaths[0] ?? null);
};

const requireString = (value: unknown, label: string): string => {
  if (typeof value !== 'string' || value.length === 0 || value.length > 512) {
    throw new Error(`Invalid ${label}.`);
  }
  return value;
};

const registerWorkspaceIpcHandlers = (): void => {
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.workspaceGetState,
    async () => workspaceService.getState(),
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.workspaceOpenFolder,
    async (_event: unknown, context: unknown) => {
      const parsed = parseDesktopWorkspaceContext(context);
      const folder = await pickDirectory('Open a workspace folder');
      if (!folder) {
        return null;
      }
      const workspace = workspaceService.openFolder(folder, parsed);
      emitWorkspaceState();
      return workspace;
    },
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.workspaceCreateProject,
    async (_event: unknown, request: unknown) => {
      const name = isRecord(request) ? request.name : undefined;
      const workspace = workspaceService.createProject({
        ...parseDesktopWorkspaceContext(request),
        name: requireString(name, 'project name'),
      });
      emitWorkspaceState();
      return workspace;
    },
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.workspaceSetActive,
    async (_event: unknown, workspaceId: unknown) => {
      workspaceService.setActive(
        workspaceId === null
          ? null
          : requireString(workspaceId, 'workspace id'),
      );
      return emitWorkspaceState();
    },
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.workspaceRemove,
    async (_event: unknown, workspaceId: unknown) => {
      workspaceService.remove(requireString(workspaceId, 'workspace id'));
      emitWorkspaceState();
    },
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.workspaceLinkContext,
    async (_event: unknown, workspaceId: unknown, context: unknown) => {
      const workspace = workspaceService.linkContext(
        requireString(workspaceId, 'workspace id'),
        parseDesktopWorkspaceContext(context),
      );
      emitWorkspaceState();
      return workspace;
    },
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.workspaceListDirectory,
    async (_event: unknown, workspaceId: unknown, relativePath: unknown) =>
      workspaceService.listDirectory(
        requireString(workspaceId, 'workspace id'),
        relativePath === undefined
          ? undefined
          : requireString(relativePath, 'path'),
      ),
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.workspaceReveal,
    async (_event: unknown, workspaceId: unknown) => {
      const workspace = workspaceService.getWorkspace(
        requireString(workspaceId, 'workspace id'),
      );
      shell.showItemInFolder(workspace.path);
    },
  );
  registerPrivilegedIpcHandler(
    DESKTOP_IPC_CHANNELS.workspaceChooseProjectsHome,
    async () => {
      const folder = await pickDirectory(
        'Choose where new projects are created',
        workspaceService.getState().projectsHome,
      );
      if (folder) {
        workspaceService.setProjectsHome(folder);
      }
      return emitWorkspaceState();
    },
  );
};

/**
 * Terminals run arbitrary commands and the shell is a remote origin, so the
 * first terminal of each launch needs a native confirmation that page script
 * cannot answer.
 */
const confirmLocalTerminalAccess = async (): Promise<void> => {
  if (isLocalTerminalApproved) {
    return;
  }

  const options = {
    buttons: ['Allow', 'Cancel'],
    cancelId: 1,
    defaultId: 0,
    detail:
      'Terminals run commands on this computer with your user account. Allow only if you just opened a terminal in Genfeed.',
    message: 'Allow Genfeed to open a terminal on this computer?',
    type: 'question' as const,
  };
  const { response } = mainWindow
    ? await dialog.showMessageBox(mainWindow, options)
    : await dialog.showMessageBox(options);

  if (response !== 0) {
    throw new Error('Terminal access was not allowed.');
  }

  isLocalTerminalApproved = true;
};

/**
 * The agent can run shell commands in a project folder (confined to it by the
 * operating system), so each folder needs a native confirmation, once, that
 * page script cannot answer.
 */
const askClearBrowserLogins = async (): Promise<boolean> => {
  const options = {
    buttons: ['Sign Out', 'Cancel'],
    cancelId: 1,
    defaultId: 1,
    detail:
      'This removes every login from the browser inside Genfeed. Your other browsers stay signed in.',
    message: 'Sign out of all sites in the Genfeed browser?',
    type: 'question' as const,
  };
  const { response } = mainWindow
    ? await dialog.showMessageBox(mainWindow, options)
    : await dialog.showMessageBox(options);

  return response === 0;
};

const askWorkspaceAgentFolder = async (folder: string): Promise<boolean> => {
  const options = {
    buttons: ['Allow', 'Cancel'],
    cancelId: 1,
    defaultId: 1,
    detail:
      'The agent can read, create, and change files in this folder and run commands in it, using your Claude Code. It cannot change files outside this folder (apart from temporary files) or read your home folder outside it. Allow only a folder you chose for this work.',
    message: `Allow Genfeed to work in "${folder}"?`,
    type: 'question' as const,
  };
  const { response } = mainWindow
    ? await dialog.showMessageBox(mainWindow, options)
    : await dialog.showMessageBox(options);

  return response === 0;
};

/** A conversation that runs on another computer moves here only when asked. */
const askContinueConversationHere = async (): Promise<boolean> => {
  const options = {
    buttons: ['Continue on This Computer', 'Not Now'],
    cancelId: 1,
    defaultId: 0,
    detail:
      'The agent starts a new session here from the saved messages. Files and session details on the other computer do not move.',
    message: 'This conversation runs on another computer. Continue it here?',
    type: 'question' as const,
  };
  const { response } = mainWindow
    ? await dialog.showMessageBox(mainWindow, options)
    : await dialog.showMessageBox(options);

  return response === 0;
};

/** Only an answer here, at the computer, turns remote control on. */
const askTurnOnRemoteControl = async (): Promise<boolean> => {
  const options = {
    buttons: ['Allow', 'Cancel'],
    cancelId: 1,
    defaultId: 1,
    detail:
      'When you are signed in to Genfeed somewhere else, you can send messages to the coding agents on this computer and answer what they ask to do. They work with your subscription, and in the project folder a conversation already uses. Anyone who can sign in to your account can do the same. You can turn this off at any time.',
    message: 'Allow messages from your other devices to this computer?',
    type: 'question' as const,
  };
  const { response } = mainWindow
    ? await dialog.showMessageBox(mainWindow, options)
    : await dialog.showMessageBox(options);

  return response === 0;
};

/** For a turn another client started, which no window here follows. */
const askPermissionAtComputer = async (
  { command, title }: DesktopPermissionQuestion,
  signal: AbortSignal,
): Promise<AgentPermissionDecision | null> => {
  // Without a window macOS shows the question in a way that stops the app.
  if (!mainWindow) return null;
  const { response } = await dialog.showMessageBox(mainWindow, {
    buttons: ['Allow Once', 'Decline'],
    cancelId: 1,
    defaultId: 1,
    detail: command ? `${title}\n\n${command}` : title,
    message: 'Allow local command? You started this from another device.',
    signal,
    type: 'warning',
  });
  if (signal.aborted) return null;
  return response === 0 ? 'allow-once' : 'deny';
};

const requireCliAgentRuntime = (): DesktopCliAgentRuntimeService => {
  if (!cliAgentRuntimeService) {
    throw new Error('The local agent runtime is still starting.');
  }

  return cliAgentRuntimeService;
};

/**
 * Server switches are confirmed natively, persisted, and applied by
 * relaunching so the app shell, its /v1 proxy, sessions, and the MCP
 * endpoint are all rebuilt for the new server.
 */
const switchDesktopServer = async (
  selection: IDesktopServerSelection,
): Promise<void> => {
  assertDesktopServerSwitchAvailable(
    runtimeContextStatus,
    isDesktopServerSwitchPending,
  );
  isDesktopServerSwitchPending = true;
  try {
    const target =
      selection?.kind === 'self-hosted'
        ? selection.selfHosted?.apiEndpoint || 'your self-hosted server'
        : 'Genfeed Cloud';
    const options = {
      buttons: ['Restart', 'Cancel'],
      cancelId: 1,
      defaultId: 0,
      detail:
        'Genfeed Desktop restarts to connect. You stay signed in to each server separately.',
      message: `Switch Genfeed Desktop to ${target}?`,
      type: 'question' as const,
    };
    const { response } = mainWindow
      ? await dialog.showMessageBox(mainWindow, options)
      : await dialog.showMessageBox(options);

    const profile = await commitDesktopRuntimeSwitch(
      () => runtimeContextStatus,
      response === 0,
      () => serverService.select(selection),
      (status) => {
        runtimeContextStatus = status;
        emitRuntimeContext();
      },
    );
    logService?.info(`switching desktop server to ${profile.id}`);
    studioDelegationRunner?.dispose();
    studioDelegationRunner = null;
    remoteControlService?.dispose();
    cliAgentRuntimeService?.dispose();
    await localControlPlaneServer?.stop();
    localControlPlaneServer = null;
    terminalService.killAll();
    await sessionService.detachShellCookie();
    await appShellService.stop();
    app.relaunch();
    app.exit(0);
  } finally {
    isDesktopServerSwitchPending = false;
  }
};

app.on('before-quit', (event) => {
  if (isQuitting) {
    return;
  }

  event.preventDefault();
  isQuitting = true;

  void (async () => {
    try {
      if (updaterInitTimer) {
        clearTimeout(updaterInitTimer);
        updaterInitTimer = null;
      }
      updaterService?.dispose();
      sessionRefreshService?.dispose();
      studioDelegationRunner?.dispose();
      studioDelegationRunner = null;
      remoteControlService?.dispose();
      cliAgentRuntimeService?.dispose();
      // Never let a stuck control-plane shutdown keep the app from quitting.
      await Promise.race([
        localControlPlaneServer?.stop().catch(() => undefined),
        new Promise<void>((resolve) => {
          setTimeout(resolve, 5_000).unref();
        }),
      ]);
      localControlPlaneServer = null;
      terminalService.killAll();
      await appShellService?.stop();
    } finally {
      shortcutsService.unregister();
      trayService.destroy();
      await logService?.flush();
      app.quit();
    }
  })();
});

app.on('will-quit', () => {
  if (smokeUserDataDir) {
    fs.rmSync(smokeUserDataDir, { force: true, recursive: true });
  }
});

const handleDesktopProcessException = createDesktopProcessExceptionHandler({
  captureException: (error, context) => {
    telemetryService.captureException(error, context);
  },
  exit: (code) => {
    app.exit(code);
  },
  isAppReady: () => app.isReady(),
  showFailureScreen: showDesktopStartupFailure,
  writeError: (message) => {
    try {
      process.stderr.write(message);
    } catch {
      // Parent bun/next may have closed the pipe; the file log still records it.
    }
    logService?.error(message.trim());
  },
});

process.on(DESKTOP_PROCESS_EXCEPTION_SOURCE.UNCAUGHT_EXCEPTION, (error) => {
  handleDesktopProcessException(
    error,
    DESKTOP_PROCESS_EXCEPTION_SOURCE.UNCAUGHT_EXCEPTION,
  );
});
process.on(DESKTOP_PROCESS_EXCEPTION_SOURCE.UNHANDLED_REJECTION, (reason) => {
  handleDesktopProcessException(
    reason,
    DESKTOP_PROCESS_EXCEPTION_SOURCE.UNHANDLED_REJECTION,
  );
});

void app
  .whenReady()
  .then(async () => {
    nativeTheme.themeSource = 'system';
    nativeTheme.on('updated', () => {
      mainWindow?.setBackgroundColor(
        getDesktopBootBackground(
          nativeTheme.shouldUseDarkColors ? 'dark' : 'light',
        ),
      );
    });
    registerRuntimeEnvSyncHandler();
    await runDesktopColdBootSequence({
      loadCanonicalShell: loadAppIntoMainWindow,
      openBootWindow,
      startRuntime: async () => {
        logService = new DesktopLogService(
          path.join(app.getPath('userData'), 'logs', 'main.log'),
        );
        logService.info('desktop startup');
        telemetryService.init();
        desktopStore = new DesktopStoreService(
          path.join(app.getPath('userData'), 'desktop-state.json'),
        );
        loginItemService = new DesktopLoginItemService(desktopStore);
        if (!isSmokeTest && !isVisualQa) {
          loginItemService.syncOnStartup();
        }
        serverService = new DesktopServerService(
          desktopStore,
          desktopValueCipher,
          configService.getDefaultServerProfile(),
        );
        environment = configService.getEnvironment(
          serverService.getActiveProfile(),
        );
        workspaceService = new DesktopWorkspaceService(desktopStore, {
          getServerId: () => environment.serverId,
        });
        EXTERNAL_NAVIGATION_HOSTS.add(
          new URL(environment.authEndpoint).hostname,
        );
        logService.info(`desktop server ${environment.serverId}`);
        appShellService = new DesktopAppShellService(
          environment,
          () => sessionService.getSession(),
          // Spawned server processes carve their own storage directories out of the
          // Electron data root.
          () => app.getPath('userData'),
          writeLog,
        );
        const prefetchedCheck = DesktopSessionService.prefetchSessionCheck(
          desktopStore,
          environment,
        );
        await appShellService.start();
        sessionService = new DesktopSessionService(
          desktopStore,
          environment,
          appShellService.appOrigin,
          electronSession.defaultSession.cookies,
          writeLog,
        );
        await sessionService.validateStoredSession(prefetchedCheck);
        cloudService = new DesktopCloudService(environment, () =>
          sessionService.getSession(),
        );
        workspaceAgentApprovals = new DesktopWorkspaceAgentApprovalService(
          desktopStore,
          askWorkspaceAgentFolder,
        );
        localControlPlaneServer = new LocalControlPlaneServer({
          browserHost: browserService,
          createBranch: (request) => cloudService.branchAgentThread(request),
          databasePath: resolveStudioDatabasePath({
            serverId: environment.serverId,
            userDataPath: app.getPath('userData'),
            userId: sessionService.getSession()?.userId,
          }),
          log: writeLog,
        });
        await localControlPlaneServer.start();
        localControlPlaneServer.onStateChanged(() => {
          mainWindow?.webContents.send(DESKTOP_IPC_CHANNELS.studioStateChanged);
        });
        const devices = new DesktopDeviceService(desktopStore);
        deviceService = devices;
        cliAgentRuntimeService = new DesktopCliAgentRuntimeService({
          cloud: cloudService,
          confirmContinueHere: askContinueConversationHere,
          confirmWorkspaceFolder: (folder) =>
            workspaceAgentApprovals?.confirm(folder) ?? Promise.resolve(false),
          getDevice: () => devices.getDevice(),
          onDeviceRemoved: () => devices.markRemoved(),
          getMcpEndpoint: () => environment.mcpEndpoint,
          getSessionToken: () => sessionService.getSession()?.token ?? null,
          localControlPlane: localControlPlaneServer,
          log: writeLog,
          permissionObserver: {
            opened: (prompt) =>
              remoteControlService?.permissions.opened(prompt),
            settled: (requestId) =>
              remoteControlService?.permissions.settled(requestId),
          },
          protectedDirs: [app.getPath('userData')],
          workDir: path.join(app.getPath('userData'), 'cli-agent'),
        });
        remoteControlService = new DesktopRemoteControlService({
          askPermissionHere: askPermissionAtComputer,
          cloud: cloudService,
          confirmTurnOn: askTurnOnRemoteControl,
          getAccount: () => {
            const userId = sessionService.getSession()?.userId;
            return userId ? `${environment.serverId}:${userId}` : null;
          },
          getDevice: () => devices.getDevice(),
          onDeviceRemoved: () => devices.markRemoved(),
          listApprovedFolders: async () =>
            (await workspaceAgentApprovals?.list()) ?? [],
          log: writeLog,
          onStateChanged: (state) =>
            mainWindow?.webContents.send(
              DESKTOP_IPC_CHANNELS.agentRemoteControlChanged,
              state,
            ),
          respondPermission: (response) =>
            requireCliAgentRuntime().respondPermission(response),
          startTurn: (request, questions) =>
            requireCliAgentRuntime().startTurn(
              request,
              ({ event }) => {
                if (event.type === 'permission-request') {
                  void remoteControlService?.permissions.askHere(
                    event.requestId,
                  );
                }
              },
              questions,
            ),
          store: desktopStore,
        });
        void remoteControlService.sync();
        studioDelegationRunner = new StudioDelegationRunnerService({
          cliAgentRuntime: cliAgentRuntimeService,
          localControlPlane: localControlPlaneServer,
          log: writeLog,
        });
        runtimeContextCache = null;
        getRuntimeContext();
        telemetryService.setUser(sessionService.getSession());
        registerProtocolHandling();
        configureSessionPermissions();
        registerIpcHandlers();
      },
    });

    if (isVisualQa) {
      try {
        await captureVisualQa();
        app.exit(0);
      } catch (error) {
        process.stderr.write(
          `[desktop] visual QA capture failed: ${error instanceof Error ? error.stack || error.message : String(error)}\n`,
        );
        app.exit(1);
      }
      return;
    }

    if (app.isPackaged) {
      updaterInitTimer = setTimeout(() => {
        updaterInitTimer = null;
        void import('electron-updater')
          .then(({ default: electronUpdater }) => {
            updaterService = new DesktopUpdaterService({
              autoUpdater: electronUpdater.autoUpdater,
              isPackaged: app.isPackaged,
              notify: ({ body, title }) => {
                if (Notification.isSupported()) {
                  void new Notification({ body, title }).show();
                }
              },
              onError: (error, context) => {
                telemetryService.captureException(error, context);
              },
            });
            updaterService.initialize();
          })
          .catch((error) => {
            telemetryService.captureException(error, {
              source: 'auto-updater.load',
            });
          });
      }, UPDATER_INITIAL_CHECK_DELAY_MS);
      updaterInitTimer.unref();
    }

    sessionRefreshService = new DesktopSessionRefreshService({
      log: writeLog,
      onRecovered: showRecoveredSession,
      onSignedOut: showSignedOut,
      powerEvents: powerMonitor,
      sessionService,
    });
    sessionRefreshService.start();

    const deepLinkArgument = process.argv.find((value: string) =>
      value.startsWith(`${DESKTOP_APP_PROTOCOL_SCHEME}://`),
    );

    if (deepLinkArgument) {
      void handleDeepLink(deepLinkArgument);
    }

    app.on('activate', () => {
      if (mainWindow) {
        mainWindow.show();
        mainWindow.focus();
      } else {
        void createWindow();
      }
    });
  })
  .catch(showDesktopStartupFailure);

app.on('second-instance', (_event: unknown, argv: string[]) => {
  const deepLinkArgument = argv.find((value: string) =>
    value.startsWith(`${DESKTOP_APP_PROTOCOL_SCHEME}://`),
  );

  if (deepLinkArgument) {
    void handleDeepLink(deepLinkArgument);
  }

  focusMainWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
