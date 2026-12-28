import type { IGenfeedDesktopBridge } from '@genfeedai/contracts/desktop';
import { DESKTOP_IPC_CHANNELS } from '@genfeedai/contracts/desktop';
import { contextBridge, ipcRenderer } from 'electron';
import {
  DESKTOP_RUNTIME_ENV_SYNC_CHANNEL,
  resolveDesktopRuntimeEnv,
} from './main/boot-runtime-env.util';

const desktopBridge: IGenfeedDesktopBridge = {
  agentRemoteControl: {
    getState: async () =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.agentRemoteControlGetState),
    onStateChanged: (callback) => {
      const listener = (_event: unknown, state: unknown) =>
        callback(state as Parameters<typeof callback>[0]);
      ipcRenderer.on(DESKTOP_IPC_CHANNELS.agentRemoteControlChanged, listener);

      return () => {
        ipcRenderer.off(
          DESKTOP_IPC_CHANNELS.agentRemoteControlChanged,
          listener,
        );
      };
    },
    setOn: async (isOn) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.agentRemoteControlSetOn, isOn),
  },
  agentRuntime: {
    cancelTurn: async (turnId) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.agentRuntimeCancelTurn, turnId),
    chooseWorkspaceFolder: async () =>
      ipcRenderer.invoke(
        DESKTOP_IPC_CHANNELS.agentRuntimeChooseWorkspaceFolder,
      ),
    listCapabilities: async (runtimeKey, forceRefresh) =>
      ipcRenderer.invoke(
        DESKTOP_IPC_CHANNELS.agentRuntimeListCapabilities,
        runtimeKey,
        forceRefresh,
      ),
    onEvent: (callback) => {
      const listener = (_event: unknown, payload: unknown) => {
        callback(payload as Parameters<typeof callback>[0]);
      };
      ipcRenderer.on(DESKTOP_IPC_CHANNELS.agentRuntimeEvent, listener);

      return () => {
        ipcRenderer.off(DESKTOP_IPC_CHANNELS.agentRuntimeEvent, listener);
      };
    },
    respondPermission: async (response) =>
      ipcRenderer.invoke(
        DESKTOP_IPC_CHANNELS.agentRuntimeRespondPermission,
        response,
      ),
    revealWorkspacePath: async (filePath) =>
      ipcRenderer.invoke(
        DESKTOP_IPC_CHANNELS.agentRuntimeRevealWorkspacePath,
        filePath,
      ),
    startTurn: async (request) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.agentRuntimeStartTurn, request),
  },
  app: {
    getRuntimeContext: async () =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.appRuntimeContext),
    onDidChangeRuntimeContext: (callback) => {
      const listener = (_event: unknown, context: unknown) =>
        callback(context as Parameters<typeof callback>[0]);
      ipcRenderer.on(DESKTOP_IPC_CHANNELS.runtimeContextChanged, listener);
      return () =>
        ipcRenderer.removeListener(
          DESKTOP_IPC_CHANNELS.runtimeContextChanged,
          listener,
        );
    },
    detectEditingTools: async (forceRefresh) =>
      ipcRenderer.invoke(
        DESKTOP_IPC_CHANNELS.appDetectEditingTools,
        forceRefresh === true,
      ),
    detectLocalTools: async () =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.appDetectLocalTools),
    getBootstrap: async () =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.appBootstrap),
    getDiagnostics: async () =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.appGetDiagnostics),
    openExternalPath: async (pathname) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.appOpenExternalPath, pathname),
    revealLogs: async () =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.appRevealLogs),
    onDidBootstrapChange: (callback) => {
      const listener = (_event: unknown, bootstrap: unknown) => {
        callback(bootstrap as Parameters<typeof callback>[0]);
      };
      ipcRenderer.on(DESKTOP_IPC_CHANNELS.bootstrapChanged, listener);

      return () => {
        ipcRenderer.off(DESKTOP_IPC_CHANNELS.bootstrapChanged, listener);
      };
    },
    getWindowChrome: async () =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.windowChromeState),
    getLoginItemSettings: async () =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.appGetLoginItemSettings),
    onDidChangeWindowChrome: (callback) => {
      const listener = (_event: unknown, state: unknown) =>
        callback(state as Parameters<typeof callback>[0]);
      ipcRenderer.on(DESKTOP_IPC_CHANNELS.windowChromeChanged, listener);

      return () => {
        ipcRenderer.off(DESKTOP_IPC_CHANNELS.windowChromeChanged, listener);
      };
    },
    setLoginItemSettings: async (settings) =>
      ipcRenderer.invoke(
        DESKTOP_IPC_CHANNELS.appSetLoginItemSettings,
        settings,
      ),
    onToggleSidebar: (callback) => {
      const listener = () => callback();
      ipcRenderer.on(DESKTOP_IPC_CHANNELS.toggleSidebar, listener);

      return () => {
        ipcRenderer.off(DESKTOP_IPC_CHANNELS.toggleSidebar, listener);
      };
    },
  },
  auth: {
    completeWithCode: async (code) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.authCompleteWithCode, code),
    getSession: async () =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.authGetSession),
    login: async (continuation) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.authLogin, continuation),
    logout: async () => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.authLogout),
    onDidChangeSession: (callback) => {
      const listener = (_event: unknown, session: unknown) => {
        callback(session as Parameters<typeof callback>[0]);
      };
      ipcRenderer.on(DESKTOP_IPC_CHANNELS.authChanged, listener);

      return () => {
        ipcRenderer.off(DESKTOP_IPC_CHANNELS.authChanged, listener);
      };
    },
    onDidChangeSignInProgress: (callback) => {
      const listener = (_event: unknown, progress: unknown) => {
        callback(progress as Parameters<typeof callback>[0]);
      };
      ipcRenderer.on(DESKTOP_IPC_CHANNELS.authProgress, listener);

      return () => {
        ipcRenderer.off(DESKTOP_IPC_CHANNELS.authProgress, listener);
      };
    },
  },
  browser: {
    clearLogins: async () =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.browserClearLogins),
    getState: async () =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.browserGetState),
    goBack: async () => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.browserGoBack),
    goForward: async () =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.browserGoForward),
    importLogins: async (request) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.browserImportLogins, request),
    listImportSources: async () =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.browserListImportSources),
    navigate: async (address) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.browserNavigate, address),
    onStateChanged: (callback) => {
      const listener = (_event: unknown, state: unknown) =>
        callback(state as Parameters<typeof callback>[0]);
      ipcRenderer.on(DESKTOP_IPC_CHANNELS.browserStateChanged, listener);
      return () => {
        ipcRenderer.off(DESKTOP_IPC_CHANNELS.browserStateChanged, listener);
      };
    },
    reload: async () => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.browserReload),
    setBounds: async (bounds) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.browserSetBounds, bounds),
  },
  cloud: {
    generateContent: async (params) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.cloudGenerateContent, params),
    generateHooks: async (topic, brandId) =>
      ipcRenderer.invoke(
        DESKTOP_IPC_CHANNELS.cloudGenerateHooks,
        topic,
        brandId,
      ),
    getAnalytics: async (params) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.cloudGetAnalytics, params),
    getIngredients: async (filter) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.cloudGetIngredients, filter),
    getTrends: async (platform) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.cloudGetTrends, platform),
    listAgents: async () =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.cloudListAgents),
    listProjects: async () =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.cloudListProjects),
    listWorkflows: async () =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.cloudListWorkflows),
    publishPost: async (params) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.cloudPublishPost, params),
    runAgent: async (agentId) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.cloudRunAgent, agentId),
    runWorkflow: async (params) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.cloudRunWorkflow, params),
  },
  notifications: {
    notify: async (title, body, options) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.notify, title, body, options),
    onOpenRoute: (callback) => {
      const listener = (_event: unknown, href: unknown) => {
        if (typeof href === 'string' && href.startsWith('/')) {
          callback(href);
        }
      };
      ipcRenderer.on(DESKTOP_IPC_CHANNELS.openRoute, listener);
      return () => {
        ipcRenderer.off(DESKTOP_IPC_CHANNELS.openRoute, listener);
      };
    },
    updateTrayStatus: async (status) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.trayUpdateStatus, status),
  },
  onQuickGenerate: (callback) => {
    const listener = () => callback();
    ipcRenderer.on(DESKTOP_IPC_CHANNELS.quickGenerate, listener);

    return () => {
      ipcRenderer.off(DESKTOP_IPC_CHANNELS.quickGenerate, listener);
    };
  },
  platform: process.platform,
  server: {
    getState: async () =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.serverGetState),
    select: async (selection) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.serverSelect, selection),
    validateSelfHosted: async (config) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.serverValidate, config),
  },
  studio: {
    answerDecision: async (request) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.studioAnswerDecision, request),
    cancelDelegation: async (taskId) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.studioCancelDelegation, taskId),
    createRemotePairing: async (scopes) =>
      ipcRenderer.invoke(
        DESKTOP_IPC_CHANNELS.studioCreateRemotePairing,
        scopes,
      ),
    delegateTask: async (request) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.studioDelegateTask, request),
    forkThread: async (request) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.studioForkThread, request),
    getStatus: async () =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.studioGetStatus),
    getThreadLineage: async (threadId) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.studioGetThreadLineage, threadId),
    listDecisions: async (status) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.studioListDecisions, status),
    listDelegations: async (parentThreadId) =>
      ipcRenderer.invoke(
        DESKTOP_IPC_CHANNELS.studioListDelegations,
        parentThreadId,
      ),
    listRemoteSessions: async () =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.studioListRemoteSessions),
    listSpecialists: async () =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.studioListSpecialists),
    onDidChange: (callback) => {
      const listener = () => callback();
      ipcRenderer.on(DESKTOP_IPC_CHANNELS.studioStateChanged, listener);
      return () => {
        ipcRenderer.off(DESKTOP_IPC_CHANNELS.studioStateChanged, listener);
      };
    },
    revokeRemoteSession: async (sessionId) =>
      ipcRenderer.invoke(
        DESKTOP_IPC_CHANNELS.studioRevokeRemoteSession,
        sessionId,
      ),
    withdrawDecision: async (decisionId, reason) =>
      ipcRenderer.invoke(
        DESKTOP_IPC_CHANNELS.studioWithdrawDecision,
        decisionId,
        reason,
      ),
  },
  terminal: {
    create: async (options) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.terminalCreate, options),
    kill: async (sessionId) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.terminalKill, sessionId),
    onData: (callback) => {
      const listener = (_event: unknown, payload: unknown) => {
        callback(payload as Parameters<typeof callback>[0]);
      };
      ipcRenderer.on(DESKTOP_IPC_CHANNELS.terminalData, listener);

      return () => {
        ipcRenderer.off(DESKTOP_IPC_CHANNELS.terminalData, listener);
      };
    },
    onExit: (callback) => {
      const listener = (_event: unknown, payload: unknown) => {
        callback(payload as Parameters<typeof callback>[0]);
      };
      ipcRenderer.on(DESKTOP_IPC_CHANNELS.terminalExit, listener);

      return () => {
        ipcRenderer.off(DESKTOP_IPC_CHANNELS.terminalExit, listener);
      };
    },
    resize: async (sessionId, cols, rows) =>
      ipcRenderer.invoke(
        DESKTOP_IPC_CHANNELS.terminalResize,
        sessionId,
        cols,
        rows,
      ),
    write: async (sessionId, data) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.terminalWrite, sessionId, data),
  },
  workspace: {
    chooseProjectsHome: async () =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.workspaceChooseProjectsHome),
    createProject: async (request) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.workspaceCreateProject, request),
    getState: async () =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.workspaceGetState),
    linkContext: async (workspaceId, context) =>
      ipcRenderer.invoke(
        DESKTOP_IPC_CHANNELS.workspaceLinkContext,
        workspaceId,
        context,
      ),
    listDirectory: async (workspaceId, relativePath) =>
      ipcRenderer.invoke(
        DESKTOP_IPC_CHANNELS.workspaceListDirectory,
        workspaceId,
        relativePath,
      ),
    onDidChange: (callback) => {
      const listener = (_event: unknown, state: unknown) => {
        callback(state as Parameters<typeof callback>[0]);
      };
      ipcRenderer.on(DESKTOP_IPC_CHANNELS.workspaceChanged, listener);

      return () => {
        ipcRenderer.off(DESKTOP_IPC_CHANNELS.workspaceChanged, listener);
      };
    },
    openFolder: async (context) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.workspaceOpenFolder, context),
    remove: async (workspaceId) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.workspaceRemove, workspaceId),
    revealInFileManager: async (workspaceId) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.workspaceReveal, workspaceId),
    setActive: async (workspaceId) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.workspaceSetActive, workspaceId),
  },
};

const { appOrigin, wsEndpoint } = resolveDesktopRuntimeEnv({
  argv: process.argv,
  readFromMain: () => ipcRenderer.sendSync(DESKTOP_RUNTIME_ENV_SYNC_CHANNEL),
});

if (appOrigin) {
  contextBridge.exposeInMainWorld('__GENFEED_DESKTOP_ENV__', {
    apiEndpoint: `${appOrigin}/v1`,
    ...(wsEndpoint ? { wsEndpoint } : {}),
  });
}

contextBridge.exposeInMainWorld('genfeedDesktop', desktopBridge);
