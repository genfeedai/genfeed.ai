import { isTrustedDesktopAppOrigin } from './app-shell-origin.util';

export const DESKTOP_RUNTIME_ENV_SYNC_CHANNEL = 'desktop:boot:runtime-env';

const APP_ORIGIN_ARGUMENT = '--genfeed-app-origin=';
const WS_ENDPOINT_ARGUMENT = '--genfeed-ws-endpoint=';
const TRAILING_SLASH_PATTERN = /\/$/;

export interface DesktopRuntimeEnv {
  appOrigin: string | null;
  wsEndpoint: string | null;
}

export const parseDesktopAppOrigin = (raw: unknown): string | null => {
  if (typeof raw !== 'string' || raw.length === 0) {
    return null;
  }

  try {
    const url = new URL(raw);
    if (!isTrustedDesktopAppOrigin(url.toString())) {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
};

export const parseDesktopWsEndpoint = (raw: unknown): string | null => {
  if (typeof raw !== 'string' || raw.length === 0) {
    return null;
  }

  try {
    const url = new URL(raw);
    return url.protocol === 'https:' || url.protocol === 'http:'
      ? url.toString().replace(TRAILING_SLASH_PATTERN, '')
      : null;
  } catch {
    return null;
  }
};

const readArgumentValue = (
  argv: readonly string[],
  prefix: string,
): string | null => {
  const argument = argv.find((value) => value.startsWith(prefix));
  return argument ? argument.slice(prefix.length) : null;
};

export const resolveDesktopRuntimeEnv = ({
  argv,
  readFromMain,
}: {
  argv: readonly string[];
  readFromMain?: () => unknown;
}): DesktopRuntimeEnv => {
  let ipcValue: unknown = null;
  if (readFromMain) {
    try {
      ipcValue = readFromMain();
    } catch {
      ipcValue = null;
    }
  }

  const fromMain =
    ipcValue && typeof ipcValue === 'object'
      ? (ipcValue as { appOrigin?: unknown; wsEndpoint?: unknown })
      : null;

  const appOrigin =
    parseDesktopAppOrigin(fromMain?.appOrigin) ??
    parseDesktopAppOrigin(readArgumentValue(argv, APP_ORIGIN_ARGUMENT));
  const wsEndpoint =
    parseDesktopWsEndpoint(fromMain?.wsEndpoint) ??
    parseDesktopWsEndpoint(readArgumentValue(argv, WS_ENDPOINT_ARGUMENT));

  return { appOrigin, wsEndpoint };
};

export interface DesktopRuntimeEnvSyncEvent {
  returnValue: unknown;
  sender: { mainFrame: unknown };
  senderFrame: { url: string } | null;
}

export const createDesktopRuntimeEnvSyncResponder = ({
  getAppOrigin,
  getWsEndpoint,
  isShellOrigin,
}: {
  getAppOrigin: () => string | null;
  getWsEndpoint: () => string | null;
  isShellOrigin: (rawUrl: string) => boolean;
}) => {
  return (event: DesktopRuntimeEnvSyncEvent): void => {
    const senderFrame = event.senderFrame;
    if (
      !senderFrame ||
      senderFrame !== event.sender.mainFrame ||
      !isShellOrigin(senderFrame.url)
    ) {
      event.returnValue = null;
      return;
    }

    const appOrigin = getAppOrigin();
    if (!appOrigin) {
      event.returnValue = null;
      return;
    }

    event.returnValue = {
      appOrigin,
      wsEndpoint: getWsEndpoint(),
    };
  };
};

/**
 * Starts painting the boot window immediately while the remote/bundled shell
 * and stored session initialize concurrently, then transitions into the
 * canonical shell once both are ready.
 */
export const runDesktopColdBootSequence = async ({
  loadCanonicalShell,
  openBootWindow,
  startRuntime,
}: {
  loadCanonicalShell: () => Promise<void>;
  openBootWindow: () => Promise<void>;
  startRuntime: () => Promise<void>;
}): Promise<void> => {
  const bootWindowReady = openBootWindow();
  const runtimeReady = startRuntime();
  await Promise.all([bootWindowReady, runtimeReady]);
  await loadCanonicalShell();
};
