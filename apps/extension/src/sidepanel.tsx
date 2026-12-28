import { ButtonSize, ButtonVariant, ComponentSize } from '@genfeedai/contracts';
import type { LibraryAsset } from '@genfeedai/contracts/interfaces';
import { Alert, AlertDescription } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { Plus } from 'lucide-react';
import {
  type ReactElement,
  useEffect,
  useReducer,
  useRef,
  useState,
} from 'react';
import { ChatContainer } from '~components/chat/ChatContainer';
import { CreatePanel } from '~components/create/CreatePanel';
import { ThreadList } from '~components/history/ThreadList';
import { type ActiveTab, SidebarNav } from '~components/navigation/SidebarNav';
import { ImportedSourcesPage } from '~components/pages/ImportedSourcesPage';
import { KnowledgeCapturePage } from '~components/pages/KnowledgeCapturePage';
import LoginPage from '~components/pages/LoginPage';
import { SurfaceErrorBoundary } from '~components/SurfaceErrorBoundary';
import { BrandSelector } from '~components/settings/BrandSelector';
import { OrganizationSelector } from '~components/settings/OrganizationSelector';
import { SettingsPanel } from '~components/settings/SettingsPanel';
import { GenfeedLogoIcon } from '~components/ui';
import { useAccountThemeSync } from '~hooks/use-account-theme-sync';
import { useExtensionTheme } from '~hooks/use-extension-theme';
import { useWorkspace } from '~hooks/use-workspace';
import type {
  KnowledgeHandoff,
  SourceCaptureRequest,
} from '~models/imported-source.model';
import type { CaptureMode } from '~models/knowledge-capture.model';
import { appDomain } from '~services/environment.service';
import { initializeErrorTracking } from '~services/error-tracking.service';
import { loadWorkspace } from '~services/workspace.service';
import { useChatStore } from '~store/use-chat-store';
import { usePanelNavigationStore } from '~store/use-panel-navigation-store';
import type { ExtensionMessage } from '~types/extension';

import '~style.css';
import { InlineMessage } from '@ui/primitives/inline-message';
import Spinner from '@ui/primitives/spinner';
import { SimpleTooltip } from '@ui/primitives/tooltip';

initializeErrorTracking('sidepanel');

type AuthPanelState =
  | { status: 'syncing'; error: null }
  | { status: 'authenticated'; error: null }
  | { status: 'blocked'; error: string; isSignedOut: boolean };

interface PanelState {
  activeTab: ActiveTab;
  pendingAuthor: string;
  pendingCapture?: SourceCaptureRequest;
  pendingReferences: LibraryAsset[];
  pendingContent: string;
  pendingPlatform: string;
  pendingUrl: string;
  captureMode?: CaptureMode;
}

type PanelAction =
  | { type: 'resetScope' }
  | { type: 'addToKnowledge'; handoff: KnowledgeHandoff }
  | { type: 'attachReference'; asset: LibraryAsset }
  | { type: 'openMode'; payload: ExtensionMessage }
  | { type: 'setActiveTab'; activeTab: ActiveTab };

function panelReducer(state: PanelState, action: PanelAction): PanelState {
  switch (action.type) {
    case 'resetScope':
      return {
        ...state,
        pendingAuthor: '',
        pendingContent: '',
        pendingPlatform: '',
        pendingUrl: '',
        pendingCapture: undefined,
        pendingReferences: [],
        captureMode: undefined,
      };
    case 'openMode': {
      const { type, content, url, author, platform } = action.payload;
      const activeTabByMessage: Record<ExtensionMessage['type'], ActiveTab> = {
        IDEA: 'knowledge',
        REMIX: 'remix',
        REPLY: 'reply',
        SETTINGS: 'settings',
        SOURCE: 'imported',
      };

      return {
        ...state,
        activeTab: activeTabByMessage[type],
        pendingCapture:
          type === 'SOURCE' ? action.payload.sourceCapture : undefined,
        pendingAuthor: author ?? '',
        pendingContent: content ?? '',
        pendingPlatform: platform ?? '',
        pendingUrl: url ?? '',
        captureMode: action.payload.captureMode,
      };
    }
    case 'addToKnowledge':
      return {
        ...state,
        activeTab: 'knowledge',
        captureMode: action.handoff.mode,
        pendingContent: action.handoff.text,
        pendingUrl: action.handoff.url,
      };
    case 'attachReference':
      return {
        ...state,
        activeTab: 'chat',
        pendingReferences: [
          ...state.pendingReferences.filter(
            (asset) => asset.id !== action.asset.id,
          ),
          action.asset,
        ],
      };
    case 'setActiveTab':
      return {
        ...state,
        activeTab: action.activeTab,
        pendingCapture: undefined,
      };
    default:
      return state;
  }
}

function SidePanelRoute({
  activeTab,
  pendingAuthor,
  pendingCapture,
  pendingContent,
  pendingPlatform,
  pendingReferences,
  pendingUrl,
  captureMode,
  onActiveTabChange,
  onAddToKnowledge,
  onUseReference,
}: PanelState & {
  onActiveTabChange: (activeTab: ActiveTab) => void;
  onAddToKnowledge: (handoff: KnowledgeHandoff) => void;
  onUseReference: (asset: LibraryAsset) => void;
}): ReactElement {
  switch (activeTab) {
    case 'chat':
      return <ChatContainer initialReferences={pendingReferences} />;
    case 'remix':
      return (
        <ChatContainer
          mode="remix"
          initialAuthor={pendingAuthor}
          initialPlatform={pendingPlatform}
          initialContent={pendingContent}
          initialUrl={pendingUrl}
        />
      );
    case 'reply':
      return (
        <ChatContainer
          mode="reply"
          initialAuthor={pendingAuthor}
          initialContent={pendingContent}
          initialPlatform={pendingPlatform}
          initialUrl={pendingUrl}
        />
      );
    case 'imported':
      return (
        <ImportedSourcesPage
          initialCapture={pendingCapture}
          onAddToKnowledge={onAddToKnowledge}
          onUseReference={onUseReference}
        />
      );
    case 'knowledge':
      return (
        <KnowledgeCapturePage
          initialMode={captureMode}
          initialContent={pendingContent}
          initialUrl={pendingUrl}
        />
      );
    case 'history':
      return <ThreadList onOpenThread={() => onActiveTabChange('chat')} />;
    case 'create':
      return <CreatePanel onStartChat={() => onActiveTabChange('chat')} />;
    case 'settings':
      return <SettingsPanel />;
    default:
      return <ChatContainer />;
  }
}

function SidePanelContent() {
  const isGenerating = useChatStore((s) => s.isGenerating);
  const workspace = useWorkspace();
  const mountedRevision = useRef<number | null>(null);
  if (workspace.status === 'ready')
    mountedRevision.current = workspace.snapshot.revision;
  const authState: AuthPanelState =
    workspace.status === 'ready'
      ? { status: 'authenticated', error: null }
      : workspace.status === 'blocked'
        ? {
            status: 'blocked',
            error: workspace.error,
            isSignedOut: workspace.isSignedOut === true,
          }
        : { status: 'syncing', error: null };
  const retryAuth = () => {
    void loadWorkspace({ forceRefresh: true }).catch(() => undefined);
  };
  useAccountThemeSync(workspace.status === 'ready');
  const [panelState, dispatchPanel] = useReducer(panelReducer, {
    activeTab: 'reply',
    pendingAuthor: '',
    pendingContent: '',
    pendingPlatform: '',
    pendingReferences: [],
    pendingUrl: '',
  } satisfies PanelState);

  const scopeRevision =
    workspace.status === 'ready' || workspace.status === 'refreshing'
      ? workspace.snapshot.revision
      : null;
  const [panelRevision, setPanelRevision] = useState<number | null>(null);
  if (scopeRevision !== null && panelRevision !== scopeRevision) {
    setPanelRevision(scopeRevision);
    // An OPEN_MODE can arrive before the first workspace finishes loading.
    if (panelRevision !== null) dispatchPanel({ type: 'resetScope' });
  }

  // A component inside the panel asked for another tab (for example Provider settings).
  const requestedTab = usePanelNavigationStore((s) => s.requestedTab);
  // use-effect-audit: ignore consumes a tab request from the panel navigation store
  useEffect(() => {
    if (!requestedTab) return;
    dispatchPanel({ activeTab: requestedTab, type: 'setActiveTab' });
    usePanelNavigationStore.getState().clearRequest();
  }, [requestedTab]);

  // Listen for OPEN_MODE messages from the background/content scripts
  // use-effect-audit: ignore subscribes to chrome.runtime messages
  useEffect(() => {
    // Runtime messages reach every panel. Only the clicking window can acknowledge a shortcut.
    let windowId: number | undefined;
    chrome.windows.getCurrent({}, (current) => {
      windowId = current.id;
    });
    function handleMessage(
      message: {
        type?: string;
        windowId?: number;
        payload?: ExtensionMessage;
      },
      _sender: chrome.runtime.MessageSender,
      respond?: (response: { opened: boolean }) => void,
    ) {
      if (
        message.type !== 'OPEN_MODE' ||
        !message.payload ||
        (message.windowId !== undefined && message.windowId !== windowId)
      ) {
        return;
      }
      dispatchPanel({ payload: message.payload, type: 'openMode' });
      respond?.({ opened: true });
    }

    chrome.runtime.onMessage.addListener(handleMessage);
    return () => chrome.runtime.onMessage.removeListener(handleMessage);
  }, []);

  const isInitial = mountedRevision.current === null;
  if (authState.status === 'syncing' && isInitial) {
    return (
      <div className="flex h-screen items-center justify-center bg-background">
        <Spinner size={ComponentSize.XL} tone="primary" />
      </div>
    );
  }

  const recovery =
    authState.status === 'blocked' && authState.isSignedOut ? (
      <div className="h-screen overflow-y-auto bg-background">
        <LoginPage />
      </div>
    ) : authState.status === 'blocked' ? (
      <div className="flex h-screen flex-col items-center justify-center gap-3 bg-background p-6">
        <Alert className="max-w-sm" size="sm" variant="destructive">
          <AlertDescription>{authState.error}</AlertDescription>
        </Alert>
        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={retryAuth}>
            Retry
          </Button>
          <Button
            type="button"
            variant={ButtonVariant.SECONDARY}
            onClick={() => {
              void chrome.tabs.create({ url: appDomain }).catch(() => {
                window.open(appDomain, '_blank', 'noopener,noreferrer');
              });
            }}
          >
            Open Genfeed
          </Button>
        </div>
      </div>
    ) : null;
  if (isInitial && recovery) return recovery;

  const setActiveTab = (activeTab: ActiveTab) =>
    dispatchPanel({ activeTab, type: 'setActiveTab' });

  return (
    <>
      {recovery}
      <div
        hidden={
          workspace.status !== 'ready' && workspace.status !== 'refreshing'
        }
        aria-busy={workspace.status === 'refreshing'}
        className="gf-app flex h-screen min-w-0 flex-col bg-background text-foreground"
      >
        <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border px-3">
          <SimpleTooltip label="Genfeed">
            <span className="flex shrink-0 items-center">
              <GenfeedLogoIcon className="size-6" />
              <span className="sr-only">Genfeed</span>
            </span>
          </SimpleTooltip>
          <div className="grid min-w-0 flex-1 grid-cols-2 gap-1">
            <OrganizationSelector />
            <BrandSelector />
          </div>
          <Button
            variant={ButtonVariant.GHOST}
            size={ButtonSize.ICON}
            withWrapper={false}
            icon={<Plus className="size-4" />}
            ariaLabel="New conversation"
            isDisabled={isGenerating || workspace.status !== 'ready'}
            onClick={() => {
              useChatStore.getState().clearMessages();
              useChatStore.getState().setActiveThread(null);
              setActiveTab('chat');
            }}
          />
        </header>
        <SidebarNav
          activeTab={panelState.activeTab}
          onTabChange={setActiveTab}
        />
        {workspace.status === 'refreshing' && (
          <InlineMessage tone="muted">
            Checking your Genfeed workspace…
          </InlineMessage>
        )}
        <main
          inert={workspace.status !== 'ready'}
          className="min-h-0 min-w-0 flex-1 overflow-hidden"
        >
          <SidePanelRoute
            key={mountedRevision.current ?? 'loading'}
            {...panelState}
            onActiveTabChange={setActiveTab}
            onAddToKnowledge={(handoff) =>
              dispatchPanel({ handoff, type: 'addToKnowledge' })
            }
            onUseReference={(asset) =>
              dispatchPanel({ asset, type: 'attachReference' })
            }
          />
        </main>
      </div>
    </>
  );
}

function ThemedSidePanel() {
  const isThemeReady = useExtensionTheme();

  return isThemeReady ? <SidePanelContent /> : null;
}

export default function SidePanel() {
  return (
    <SurfaceErrorBoundary surface="side panel">
      <ThemedSidePanel />
    </SurfaceErrorBoundary>
  );
}
