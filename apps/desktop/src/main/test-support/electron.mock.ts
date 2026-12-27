// @ts-nocheck
import { mock } from 'bun:test';

export type ElectronMenuItem = {
  accelerator?: string;
  click?: () => void;
  enabled?: boolean;
  label?: string;
  role?: string;
  submenu?: ElectronMenuItem[];
  type?: 'separator';
};

export const electronMockState = {
  app: {
    defaultProtocols: [] as string[],
    loginItemSettingsCalls: [] as Array<{ openAtLogin: boolean }>,
    quitCalls: 0,
    userDataPath: '',
  },
  browser: {
    createView: (_options: unknown): unknown => ({}),
    openSession: (_partition: string): unknown => ({}),
  },
  dialog: {
    openResult: {
      canceled: false,
      filePaths: [] as string[],
    },
  },
  menu: {
    applicationMenu: null as ElectronMenuItem[] | null,
  },
  protocol: {
    handledSchemes: [] as string[],
    handlers: new Map<
      string,
      (request: Request) => Promise<Response> | Response
    >(),
    privilegedSchemes: [] as string[],
  },
  net: {
    fetchRequests: [] as string[],
    response: new Response(new Uint8Array([1, 2, 3]), {
      headers: { 'Content-Type': 'application/octet-stream' },
      status: 200,
    }),
  },
  safeStorage: {
    decryptString: (buffer: Buffer) => buffer.toString('utf8'),
    encryptString: (value: string) => Buffer.from(value, 'utf8'),
    isEncryptionAvailable: () => true,
  },
  shell: {
    externalUrls: [] as string[],
    revealedPaths: [] as string[],
  },
  shortcuts: {
    registered: [] as Array<{
      accelerator: string;
      handler: () => void;
    }>,
    unregisterAllCalls: 0,
  },
  tray: {
    clickHandler: null as (() => void) | null,
    contextMenu: null as ElectronMenuItem[] | null,
    destroyed: false,
    iconPath: '',
    isTemplateImage: false,
    title: '',
    tooltip: '',
  },
};

export const resetElectronMockState = (): void => {
  electronMockState.safeStorage.decryptString = (buffer: Buffer) =>
    buffer.toString('utf8');
  electronMockState.safeStorage.encryptString = (value: string) =>
    Buffer.from(value, 'utf8');
  electronMockState.safeStorage.isEncryptionAvailable = () => true;
  electronMockState.app.defaultProtocols = [];
  electronMockState.app.loginItemSettingsCalls = [];
  electronMockState.app.quitCalls = 0;
  electronMockState.dialog.openResult = {
    canceled: false,
    filePaths: [],
  };
  electronMockState.menu.applicationMenu = null;
  electronMockState.protocol.handledSchemes = [];
  electronMockState.protocol.handlers.clear();
  electronMockState.protocol.privilegedSchemes = [];
  electronMockState.net.fetchRequests = [];
  electronMockState.net.response = new Response(new Uint8Array([1, 2, 3]), {
    headers: { 'Content-Type': 'application/octet-stream' },
    status: 200,
  });
  electronMockState.shell.externalUrls = [];
  electronMockState.shell.revealedPaths = [];
  electronMockState.shortcuts.registered = [];
  electronMockState.shortcuts.unregisterAllCalls = 0;
  electronMockState.tray.clickHandler = null;
  electronMockState.tray.contextMenu = null;
  electronMockState.tray.destroyed = false;
  electronMockState.tray.iconPath = '';
  electronMockState.tray.isTemplateImage = false;
  electronMockState.tray.title = '';
  electronMockState.tray.tooltip = '';
};

type FakeNativeImage = {
  path: string;
  setTemplateImage: (value: boolean) => void;
};

const createFakeNativeImage = (iconPath: string): FakeNativeImage => ({
  path: iconPath,
  setTemplateImage: (value: boolean) => {
    electronMockState.tray.isTemplateImage = value;
  },
});

class FakeTray {
  constructor(icon: string | FakeNativeImage) {
    electronMockState.tray.iconPath =
      typeof icon === 'string' ? icon : icon.path;
  }

  destroy(): void {
    electronMockState.tray.destroyed = true;
  }

  on(event: string, handler: () => void): void {
    if (event === 'click') {
      electronMockState.tray.clickHandler = handler;
    }
  }

  setContextMenu(menu: { template: ElectronMenuItem[] }): void {
    electronMockState.tray.contextMenu = menu.template;
  }

  setTitle(value: string): void {
    electronMockState.tray.title = value;
  }

  setToolTip(value: string): void {
    electronMockState.tray.tooltip = value;
  }
}

mock.module('electron', () => ({
  app: {
    getPath: () => electronMockState.app.userDataPath,
    quit: () => {
      electronMockState.app.quitCalls += 1;
    },
    setAsDefaultProtocolClient: (protocol: string) => {
      electronMockState.app.defaultProtocols.push(protocol);
      return true;
    },
    setLoginItemSettings: (settings: { openAtLogin: boolean }) => {
      electronMockState.app.loginItemSettingsCalls.push(settings);
    },
  },
  dialog: {
    showOpenDialog: async () => electronMockState.dialog.openResult,
  },
  globalShortcut: {
    register: (accelerator: string, handler: () => void) => {
      electronMockState.shortcuts.registered.push({ accelerator, handler });
      return true;
    },
    unregisterAll: () => {
      electronMockState.shortcuts.registered = [];
      electronMockState.shortcuts.unregisterAllCalls += 1;
    },
  },
  Menu: {
    buildFromTemplate: (template: ElectronMenuItem[]) => ({ template }),
    setApplicationMenu: (menu: { template: ElectronMenuItem[] }) => {
      electronMockState.menu.applicationMenu = menu.template;
    },
  },
  nativeImage: {
    createFromPath: createFakeNativeImage,
  },
  safeStorage: electronMockState.safeStorage,
  protocol: {
    handle: (
      scheme: string,
      handler: (request: Request) => Promise<Response> | Response,
    ) => {
      electronMockState.protocol.handledSchemes.push(scheme);
      electronMockState.protocol.handlers.set(scheme, handler);
    },
    registerSchemesAsPrivileged: (schemes: Array<{ scheme: string }>) => {
      electronMockState.protocol.privilegedSchemes.push(
        ...schemes.map(({ scheme }) => scheme),
      );
    },
  },
  net: {
    fetch: async (targetUrl: string) => {
      electronMockState.net.fetchRequests.push(targetUrl);
      return electronMockState.net.response;
    },
  },
  shell: {
    openExternal: async (targetUrl: string) => {
      electronMockState.shell.externalUrls.push(targetUrl);
    },
    showItemInFolder: (targetPath: string) => {
      electronMockState.shell.revealedPaths.push(targetPath);
    },
  },
  session: {
    fromPartition: (partition: string) =>
      electronMockState.browser.openSession(partition),
  },
  Tray: FakeTray,
  WebContentsView: class {
    constructor(options: unknown) {
      // biome-ignore lint/correctness/noConstructorReturn: the test supplies the view
      return electronMockState.browser.createView(options);
    }
  },
}));
