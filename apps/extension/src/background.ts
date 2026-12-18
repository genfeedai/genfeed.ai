import { IngredientStatus } from '@genfeedai/contracts';
import {
  REPLY_VARIANT_TONES,
  TEXT_ACTION_MODES,
} from '@genfeedai/contracts/constants/text-action.constant';
import type {
  AgentArtifactReference,
  ExtensionWorkspaceSnapshot,
  ReplyVariantsResult,
} from '@genfeedai/contracts/interfaces';
import type { SourceCaptureRequest } from '~models/imported-source.model';
import type { CaptureMode } from '~models/knowledge-capture.model';
import { AgentToolsService } from '~services/agent-tools.service';
import { authService } from '~services/auth.service';
// Source of truth: environment.service.ts (PLASMO_PUBLIC_* config boundary)
import {
  apiEndpoint,
  ingredientsEndpoint,
  isGenfeedAuthUrl,
} from '~services/environment.service';
import { initializeErrorTracking } from '~services/error-tracking.service';
import { waitForGeneratedImage } from '~services/generated-image-polling';
import {
  handleImportedSourceMessage,
  IMPORTED_SOURCE_EVENTS,
} from '~services/imported-source-message';
import {
  discardKnowledgeCapture,
  enqueueKnowledgeCapture,
  getCaptureBrand,
  listCaptureSpaces,
  listKnowledgeCaptures,
  retryKnowledgeCapture,
  setCaptureBrand,
} from '~services/knowledge-capture.service';
import {
  handlePageRequestMessage,
  PAGE_REQUEST_EVENTS,
} from '~services/page-request-message';
import {
  handlePublicationCaptureMessage,
  initializePublicationCapture,
  registerExtensionWrittenText,
} from '~services/publication-capture.service';
import {
  handleSourceRemixMessage,
  SOURCE_REMIX_EVENTS,
} from '~services/source-remix-message';
import {
  ActionRoutingError,
  routeReplyVariants,
  routeTextAction,
} from '~services/text-action-router.service';
import {
  assertWorkspace,
  loadWorkspace,
  requireWorkspace,
  scopedWorkspaceRequest,
} from '~services/workspace.service';
import type {
  ExtensionMessage,
  ReplyVariantsRequest,
  TextActionRequest,
} from '~types/extension';
import {
  extractKnowledgeSnapshot,
  prepareKnowledgeSnapshot,
  sanitizeCaptureText,
  sanitizeCaptureUrl,
} from '~utils/knowledge-snapshot.util';
import { logger } from '~utils/logger.util';

const WWW_PREFIX_PATTERN = /^www\./;

// Type for Chrome extension sendResponse callback
type SendResponse = (response?: Record<string, unknown>) => void;

// API base URL — includes /v1 suffix; sourced from environment.service.ts apiEndpoint
const API_BASE = apiEndpoint;
const API_ORIGIN = URL.canParse(API_BASE) ? new URL(API_BASE).origin : null;

initializeErrorTracking('background');
initializePublicationCapture();

// Keep the toolbar popup reachable, including after upgrading from direct panel access.
chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: false })
  .catch((err) => logger.error('Failed to set side panel behavior', err));

const CONTEXT_MENU_REMIX = 'genfeed-remix';
const CONTEXT_MENU_IDEA = 'genfeed-idea';
const CONTEXT_MENU_SOURCE = 'genfeed-source';

chrome.runtime.onInstalled.addListener(() => {
  // Remove stale items before recreating
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      contexts: ['selection', 'page', 'link'],
      id: CONTEXT_MENU_REMIX,
      title: 'Remix with Genfeed',
    });

    chrome.contextMenus.create({
      contexts: ['selection', 'page', 'link', 'image', 'video', 'audio'],
      id: CONTEXT_MENU_SOURCE,
      title: 'Save source to Genfeed',
    });

    chrome.contextMenus.create({
      contexts: ['selection', 'page', 'link'],
      id: CONTEXT_MENU_IDEA,
      title: 'Add to Genfeed Knowledge',
    });
  });
});

/** What a context-menu click asks to capture, from the element that was clicked. */
function sourceCaptureFor(
  info: chrome.contextMenus.OnClickData,
  pageUrl: string,
): SourceCaptureRequest {
  const mediaType = info.mediaType;
  if (
    (mediaType === 'image' || mediaType === 'video' || mediaType === 'audio') &&
    info.srcUrl
  ) {
    return {
      mediaKind: mediaType,
      pageUrl,
      scope: 'media',
      targetUrl: info.srcUrl,
    };
  }
  if (info.selectionText) {
    return { pageUrl, scope: 'selection' };
  }
  if (info.linkUrl) {
    return { pageUrl, scope: 'link', targetUrl: info.linkUrl };
  }
  return { pageUrl, scope: 'page' };
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab?.id) {
    return;
  }

  const pageUrl = info.pageUrl ?? tab.url ?? '';
  const content =
    info.menuItemId === CONTEXT_MENU_IDEA ||
    info.menuItemId === CONTEXT_MENU_SOURCE
      ? ''
      : (info.selectionText ?? info.linkUrl ?? '');
  const url = info.linkUrl ?? pageUrl;

  let messageType: ExtensionMessage['type'] | null = null;

  if (info.menuItemId === CONTEXT_MENU_REMIX) {
    messageType = 'REMIX';
  } else if (info.menuItemId === CONTEXT_MENU_IDEA) {
    messageType = 'IDEA';
  } else if (info.menuItemId === CONTEXT_MENU_SOURCE) {
    messageType = 'SOURCE';
  }

  if (!messageType) {
    return;
  }

  const payload: ExtensionMessage = {
    content,
    type: messageType,
    url,
    captureMode: info.selectionText
      ? 'selection'
      : info.linkUrl
        ? 'link'
        : 'page',
    ...(messageType === 'SOURCE'
      ? { sourceCapture: sourceCaptureFor(info, pageUrl) }
      : {}),
  };

  // Open side panel then forward the message
  chrome.sidePanel
    .open({ tabId: tab.id })
    .then(() => {
      // Small delay to let the panel boot before receiving the message
      setTimeout(() => {
        chrome.runtime.sendMessage({ payload, type: 'OPEN_MODE' }).catch(() => {
          // Side panel may not be fully ready; retry once
          setTimeout(() => {
            chrome.runtime
              .sendMessage({ payload, type: 'OPEN_MODE' })
              .catch(() => {});
          }, 500);
        });
      }, 300);
    })
    .catch((err) => logger.error('Failed to open side panel', err));
});

chrome.storage.onChanged.addListener((changes) => {
  if (
    changes.extension_workspace_changed ||
    (changes.genfeed_token && !changes.genfeed_token.newValue)
  )
    void loadWorkspace({
      forceRefresh: true,
      isStoredSelectionPreferred: Boolean(changes.extension_workspace_changed),
    }).catch(() => undefined);
});

// Request types for background handlers
interface ImagePromptRequest {
  prompt?: string;
  referenceImageUrl?: string;
  referenceImage?: string;
}

interface AutoModelRequest {
  content?: string;
}

interface BookmarkData {
  author?: string;
  authorHandle?: string;
  brandId?: string;
  content?: string;
  description?: string;
  intent?: string;
  mediaUrls?: string[];
  platform?: string;
  platformData?: Record<string, unknown>;
  thumbnailUrl?: string;
  title?: string;
  type?: string;
  url?: string;
}

/**
 * Create authenticated headers for API requests
 */
const requestScopes = new WeakMap<Headers, ExtensionWorkspaceSnapshot>();

async function workspaceFetch(
  url: string,
  options: RequestInit = {},
): Promise<Response> {
  const workspace =
    options.headers instanceof Headers
      ? (requestScopes.get(options.headers) ?? (await requireWorkspace()))
      : await requireWorkspace();
  const parsedUrl = new URL(url);
  let requestedBrand =
    parsedUrl.searchParams.get('brandId') ??
    parsedUrl.searchParams.get('brand');
  if (typeof options.body === 'string') {
    const body = JSON.parse(options.body) as Record<string, unknown>;
    const context =
      typeof body.context === 'object' && body.context !== null
        ? (body.context as Record<string, unknown>)
        : null;
    if (typeof body.brandId === 'string') requestedBrand = body.brandId;
    else if (typeof context?.brandId === 'string')
      requestedBrand = context.brandId;
    if (
      Array.isArray(body.artifactReferences) &&
      body.artifactReferences.some((item: unknown) => {
        if (typeof item !== 'object' || item === null) return true;
        const reference = item as Record<string, unknown>;
        return (
          reference.organizationId !== workspace.organizationId ||
          reference.brandId !== workspace.brandId
        );
      })
    )
      throw new Error(
        'These Library assets belong to another workspace or brand.',
      );
  }
  if (requestedBrand && requestedBrand !== workspace.brandId)
    throw new Error('Select the original brand before running this action.');
  const response = await scopedWorkspaceRequest(url, options, workspace);
  const parse = response.json.bind(response);
  response.json = async () => {
    const value = await parse();
    assertWorkspace(workspace);
    return value;
  };
  return response;
}

async function getAuthHeaders(): Promise<Headers | null> {
  const token = await authService.getToken();
  if (!token) {
    return null;
  }
  const workspace = await requireWorkspace();
  const headers = new Headers({
    'x-genfeed-organization-id': workspace.organizationId,
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  });
  requestScopes.set(headers, workspace);
  return headers;
}

/**
 * Send error response with consistent format
 */
function sendError(
  sendResponse: SendResponse,
  message: string,
  error?: unknown,
): void {
  const errorMessage = error instanceof Error ? error.message : message;
  sendResponse({
    error: errorMessage,
    ...(error instanceof ActionRoutingError
      ? { recovery: error.recovery }
      : {}),
    success: false,
  });
}

/**
 * Execute authenticated API request with standard error handling
 */
async function executeAuthenticatedRequest<T>(
  endpoint: string,
  options: RequestInit,
  sendResponse: SendResponse,
  onSuccess: (data: T) => void,
  errorContext: string,
): Promise<void> {
  try {
    const headers = await getAuthHeaders();
    if (!headers) {
      sendResponse({ error: 'Not authenticated', success: false });
      return;
    }

    const response = await workspaceFetch(`${API_BASE}${endpoint}`, {
      ...options,
      headers,
    });

    const data = await response.json();
    if (response.ok) {
      onSuccess(data);
    } else {
      sendResponse({
        error: data.message || `Failed to ${errorContext}`,
        success: false,
      });
    }
  } catch (error) {
    logger.error(`Error: ${errorContext}`, error);
    sendError(sendResponse, `Failed to ${errorContext}`, error);
  }
}

// Listen for messages from content scripts and popup
// Returning true keeps Chrome's response channel open for asynchronous handlers.
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request?.type === 'CONTENT_INSERTED') {
    // Only text the extension inserted into a composer may later be captured.
    if (request.payload?.success === true && sender.tab)
      void registerExtensionWrittenText(request.payload.content, sender);
    return false;
  }
  if (
    typeof request?.event === 'string' &&
    request.event.startsWith('publicationCapture')
  ) {
    void handlePublicationCaptureMessage(request, sender)
      .then(sendResponse)
      .catch((error: unknown) =>
        sendError(sendResponse, 'Publication recording failed.', error),
      );
    return true;
  }
  const captureHandlers: Record<string, () => Promise<unknown>> = {
    captureBrand: () => getCaptureBrand(),
    captureSetBrand: () => setCaptureBrand(request.brandId),
    captureSave: () => enqueueKnowledgeCapture(request.payload),
    captureList: () => listKnowledgeCaptures(),
    captureRetry: () => retryKnowledgeCapture(request.id),
    captureDiscard: () => discardKnowledgeCapture(request.id),
    captureSpaces: () => listCaptureSpaces(request.brandId),
    captureSnapshot: () => captureCurrentTab(request.mode, request.url),
  };
  const captureHandler = Object.hasOwn(captureHandlers, request.event)
    ? captureHandlers[request.event]
    : undefined;
  if (captureHandler) {
    captureHandler()
      .then((data) => sendResponse({ success: true, data }))
      .catch((error) =>
        sendError(sendResponse, 'Could not capture this source', error),
      );
    return true;
  }
  if (IMPORTED_SOURCE_EVENTS.has(request.event)) {
    handleImportedSourceMessage(request, sender, sendResponse);
    return true;
  }
  if (SOURCE_REMIX_EVENTS.has(request.event)) {
    handleSourceRemixMessage(request, sendResponse);
    return true;
  }
  if (PAGE_REQUEST_EVENTS.has(request.event)) {
    handlePageRequestMessage(request, sendResponse, fetchBlobAsDataUrl);
    return true;
  }
  switch (request.event) {
    case 'checkAuth':
      checkAuthentication(sendResponse);
      return true;

    case 'saveBookmark':
      saveBookmark(request.data, sendResponse, sender).catch((error) =>
        sendError(sendResponse, 'Could not open this capture', error),
      );
      return true;

    case 'generateReply':
      generateSingleReply(request, sendResponse);
      return true;

    case 'generateReplyVariants':
      generateReplyVariants(request, sendResponse);
      return true;

    case 'createVideo':
      createVideoFromPrompt(request.prompt, sendResponse);
      return true;

    case 'refineText':
      refineText(request, sendResponse);
      return true;

    case 'generatePostImage':
      generateImageFromTweet(request.postContent, sendResponse);
      return true;

    case 'getVideos':
      getLatestVideos(sendResponse);
      return true;

    case 'generateImage':
      generateImageFromPrompt(request, sendResponse);
      return true;

    case 'generateReplyWithMedia':
      generateReplyWithMedia(request, sendResponse);
      return true;

    case 'fetchImageAsDataUrl':
      fetchImageAsDataUrl(request.imageUrl, sendResponse);
      return true;

    case 'generateReplyWithVideo':
      generateReplyWithVideo(request, sendResponse);
      return true;

    case 'autoModel':
      processWithAutoModel(request, sendResponse);
      return true;

    case 'logout':
      logout();
      break;

    // === Side Panel Chat Handlers ===

    case 'chatCreateThread':
      handleChatCreateThread(request.payload, sendResponse);
      return true;

    case 'chatSendMessage':
      handleChatSendMessage(request.payload, sendResponse);
      return true;

    case 'chatGetThreads':
      handleChatGetThreads(request.payload, sendResponse);
      return true;

    case 'chatGetMessages':
      handleChatGetMessages(request.payload, sendResponse);
      return true;

    case 'getBrands':
      handleGetBrands(sendResponse);
      return true;

    case 'getBrandVoice':
      handleGetBrandVoice(request.payload, sendResponse);
      return true;

    case 'getCredentials':
      handleGetCredentials(request.payload, sendResponse);
      return true;

    case 'startOAuth':
      handleStartOAuth(request.payload, sendResponse);
      return true;

    case 'RELAY_TO_CONTENT':
      handleRelayToContent(request.payload, sendResponse);
      return true;

    // === Remix / Reply / Idea keyboard shortcut handlers ===

    case 'SHORTCUT_REMIX':
      handleShortcutMode('REMIX', request.payload, sendResponse, sender);
      return true;

    case 'SHORTCUT_REPLY':
      handleShortcutMode('REPLY', request.payload, sendResponse, sender);
      return true;

    case 'SHORTCUT_IDEA':
      handleShortcutMode('IDEA', request.payload, sendResponse, sender);
      return true;

    case 'openProviderSettings':
      handleShortcutMode('SETTINGS', undefined, sendResponse, sender);
      return true;
  }
});

// === Shortcut Mode Handler ===

async function handleShortcutMode(
  type: ExtensionMessage['type'],
  payload:
    | Partial<Omit<ExtensionMessage, 'type' | 'sourceCapture'>>
    | undefined,
  sendResponse: SendResponse,
  sender: chrome.runtime.MessageSender,
): Promise<void> {
  try {
    // sidePanel.open() only works inside the user's click. The page that sent
    // this message is the tab they clicked in, and opening before any await
    // keeps the click alive; querying the active tab first loses it.
    const senderTabId = sender.tab?.id;
    if (senderTabId !== undefined) {
      await chrome.sidePanel.open({ tabId: senderTabId });
    }
    const tab =
      sender.tab ??
      (await chrome.tabs.query({ active: true, currentWindow: true }))[0];

    if (!tab?.id) {
      sendResponse({ error: 'No active tab', success: false });
      return;
    }

    const message: ExtensionMessage = {
      author: payload?.author,
      content: payload?.content ?? '',
      platform: payload?.platform,
      captureMode: payload?.captureMode,
      type,
      url: payload?.url ?? tab.url ?? '',
    };

    if (senderTabId === undefined) {
      await chrome.sidePanel.open({ tabId: tab.id });
    }

    // A cold panel may still be loading its scripts after sidePanel.open resolves.
    for (const delay of [0, 100, 250, 500, 1000]) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      const response = await chrome.runtime
        .sendMessage({
          payload: message,
          type: 'OPEN_MODE',
          windowId: tab.windowId,
        })
        .catch(() => undefined);
      if (response?.opened) {
        sendResponse({ success: true });
        return;
      }
    }
    sendResponse({
      error: 'The side panel did not respond. Try again.',
      success: false,
    });
  } catch (err) {
    logger.error('Shortcut mode error', err);
    sendResponse({ error: 'Failed to open mode', success: false });
  }
}

async function checkAuthentication(sendResponse: SendResponse): Promise<void> {
  try {
    const authState = await authService.isAuthenticated();
    sendResponse({
      error: authState.error,
      isAuthenticated: authState.isAuthenticated,
      token: authState.token,
    });
  } catch (error) {
    logger.error('Error checking authentication', error);
    sendResponse({
      error: error instanceof Error ? error.message : 'Unknown error',
      isAuthenticated: false,
      token: null,
    });
  }
}

async function captureCurrentTab(mode: CaptureMode = 'page', url?: string) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url) throw new Error('Open a page before capturing.');
  sanitizeCaptureUrl(tab.url);
  const targetUrl = url
    ? sanitizeCaptureUrl(url)
    : mode === 'social'
      ? sanitizeCaptureUrl(tab.url)
      : undefined;
  if (
    targetUrl &&
    (mode === 'page' || mode === 'selection') &&
    targetUrl !== sanitizeCaptureUrl(tab.url)
  ) {
    throw new Error(
      'The active page changed. Return to the source page or save its link.',
    );
  }
  if (targetUrl && mode === 'social') {
    const host = (value: string) =>
      new URL(value).hostname
        .replace(WWW_PREFIX_PATTERN, '')
        .replace('twitter.com', 'x.com');
    if (host(targetUrl) !== host(tab.url))
      throw new Error('Return to the social post before capturing it.');
  }
  if (mode === 'link')
    return prepareKnowledgeSnapshot({
      mode,
      title: targetUrl ? new URL(targetUrl).hostname : (tab.title ?? ''),
      url: targetUrl ?? tab.url,
      text: '',
    });
  const result = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: extractKnowledgeSnapshot,
    args: [mode, targetUrl],
  });
  if (!result[0]?.result)
    throw new Error(
      'This page does not allow capture. Save its link or select another page.',
    );
  return prepareKnowledgeSnapshot(result[0].result);
}

/** A reply request that names a post, a platform, a key and a known tone. */
function readReplyVariantsRequest(
  request: Partial<ReplyVariantsRequest>,
): ReplyVariantsRequest {
  if (
    typeof request.postContent !== 'string' ||
    !request.postContent.trim() ||
    typeof request.platform !== 'string' ||
    !request.platform ||
    typeof request.requestKey !== 'string' ||
    !request.tone ||
    !(REPLY_VARIANT_TONES as readonly string[]).includes(request.tone)
  ) {
    throw new Error('Open a post to reply to first.');
  }
  return {
    platform: request.platform,
    postAuthor: request.postAuthor,
    postContent: request.postContent,
    requestKey: request.requestKey,
    tone: request.tone,
    variants: request.variants,
  };
}

/** Reply options from Genfeed cloud only, for flows that attach media (#4342). */
async function draftReplyVariants(
  request: Partial<ReplyVariantsRequest>,
): Promise<ReplyVariantsResult> {
  const token = await authService.getToken();
  if (!token) throw new Error('Not authenticated');
  return new AgentToolsService(token).generateReplyVariants(
    readReplyVariantsRequest(request),
  );
}

/** Reply options cloud first; a configured local provider answers only after a confirmed cloud failure (#4346). */
function routedReplyVariants(
  request: Partial<ReplyVariantsRequest> & { retry?: boolean },
) {
  return routeReplyVariants({
    ...readReplyVariantsRequest(request),
    retry: request.retry === true,
  });
}

async function generateReplyVariants(
  request: Partial<ReplyVariantsRequest> & { retry?: boolean },
  sendResponse: SendResponse,
): Promise<void> {
  try {
    const { result, routing } = await routedReplyVariants(request);
    sendResponse({ result, routing, success: true });
  } catch (error) {
    sendError(sendResponse, 'Failed to generate replies', error);
  }
}

/** One reply in the default tone, for the single-click reply button. */
async function generateSingleReply(
  request: Partial<ReplyVariantsRequest> & { retry?: boolean },
  sendResponse: SendResponse,
): Promise<void> {
  try {
    const {
      result: { variants },
      routing,
    } = await routedReplyVariants({
      ...request,
      requestKey:
        typeof request.requestKey === 'string'
          ? request.requestKey
          : crypto.randomUUID(),
      tone: 'add-value',
      variants: 1,
    });
    sendResponse({ reply: variants[0], routing, success: true, variants });
  } catch (error) {
    sendError(sendResponse, 'Failed to generate reply', error);
  }
}

async function refineText(
  request: Partial<TextActionRequest> & { retry?: boolean },
  sendResponse: SendResponse,
): Promise<void> {
  try {
    if (
      !request.mode ||
      !(TEXT_ACTION_MODES as readonly string[]).includes(request.mode) ||
      typeof request.text !== 'string' ||
      !request.text.trim() ||
      typeof request.platform !== 'string' ||
      typeof request.requestKey !== 'string'
    ) {
      throw new Error('Select the text to edit first.');
    }
    const { result, routing } = await routeTextAction({
      mode: request.mode,
      platform: request.platform,
      requestKey: request.requestKey,
      retry: request.retry === true,
      text: request.text,
    });
    sendResponse({ result, routing, success: true });
  } catch (error) {
    sendError(sendResponse, 'Failed to edit the text', error);
  }
}

async function generateImageFromTweet(
  tweetContent: string,
  sendResponse: SendResponse,
): Promise<void> {
  try {
    const token = await authService.getToken();
    if (!token) throw new Error('Not authenticated');
    const result = await new AgentToolsService(token).execute('image', {
      type: 'image',
      prompt: tweetContent,
    });
    const imageUrl = result.data?.url;
    if (typeof imageUrl !== 'string' || !imageUrl) {
      throw new Error(
        'Image is still processing. Open Genfeed to view it when ready.',
      );
    }
    sendResponse({ imageUrl, success: true });
  } catch (error) {
    sendError(sendResponse, 'Failed to generate image', error);
  }
}

async function createVideoFromPrompt(
  prompt: string,
  sendResponse: SendResponse,
): Promise<void> {
  await executeAuthenticatedRequest(
    '/videos',
    { body: JSON.stringify({ text: prompt }), method: 'POST' },
    sendResponse,
    (data) => sendResponse({ data, success: true }),
    'create video',
  );
}

async function getLatestVideos(sendResponse: SendResponse): Promise<void> {
  await executeAuthenticatedRequest<{
    data?: Array<{ id: string; attributes: Record<string, unknown> }>;
  }>(
    '/videos?latest=true',
    { method: 'GET' },
    sendResponse,
    // The list route returns a JSON:API collection ({ data: [...] }), so flatten
    // resources to plain objects the same way the threads/messages handlers do.
    (data) => {
      const videos = (data.data ?? []).map((item) => ({
        id: item.id,
        ...item.attributes,
      }));
      sendResponse({ success: true, videos });
    },
    'fetch videos',
  );
}

async function generateImageFromPrompt(
  request: ImagePromptRequest,
  sendResponse: SendResponse,
): Promise<void> {
  try {
    const token = await authService.getToken();
    if (!token) throw new Error('Not authenticated');
    const reference = request.referenceImageUrl || request.referenceImage;
    const result = await new AgentToolsService(token).execute('image', {
      type: 'image',
      prompt:
        request.prompt || 'Create an image inspired by the provided reference.',
      ...(reference ? { references: [reference] } : {}),
    });
    const id = result.data?.id;
    if (typeof id !== 'string')
      throw new Error('No image returned from the action.');
    sendResponse({
      imageUrl:
        typeof result.data?.url === 'string'
          ? result.data.url
          : `${ingredientsEndpoint}/images/${id}`,
      ingredientId: id,
      success: true,
    });
  } catch (error) {
    sendError(sendResponse, 'Failed to generate image', error);
  }
}

async function processWithAutoModel(
  request: AutoModelRequest,
  sendResponse: SendResponse,
): Promise<void> {
  try {
    const token = await authService.getToken();
    if (!token) throw new Error('Not authenticated');
    const result = await new AgentToolsService(token).generateText(
      request.content || '',
      'twitter',
    );
    sendResponse({ processed: true, result, success: true });
  } catch (error) {
    sendError(sendResponse, 'Failed to process content', error);
  }
}

async function saveBookmark(
  data: BookmarkData,
  sendResponse: SendResponse,
  sender: chrome.runtime.MessageSender,
): Promise<void> {
  await handleShortcutMode(
    'IDEA',
    {
      content: sanitizeCaptureText(data.content ?? ''),
      url: data.url ? sanitizeCaptureUrl(data.url) : '',
      platform: data.platform,
      captureMode: data.content ? 'selection' : 'link',
    },
    sendResponse,
    sender,
  );
}

interface ReplyRequest {
  platform: string;
  postContent: string;
  postAuthor: string;
}

interface ReplyResult {
  reply: string;
  headers: Headers;
  token: string;
}

/**
 * Generate reply text - shared by generateReplyWithMedia and generateReplyWithVideo
 */
async function generateReplyText(
  request: ReplyRequest,
): Promise<ReplyResult | { error: string }> {
  const token = await authService.getToken();
  if (!token) {
    return { error: 'Not authenticated' };
  }

  const headers = new Headers({
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  });

  try {
    const { variants } = await draftReplyVariants({
      platform: request.platform,
      postAuthor: request.postAuthor,
      postContent: request.postContent,
      requestKey: crypto.randomUUID(),
      tone: 'add-value',
      variants: 1,
    });
    return { headers, reply: variants[0], token };
  } catch (error) {
    return {
      error:
        error instanceof Error ? error.message : 'Failed to generate reply',
    };
  }
}

interface MediaReplyRequest {
  postId: string;
  url: string;
  postContent: string;
  postAuthor: string;
  platform: string;
  mediaType: 'image' | 'gif' | 'video';
  imagePrompt?: string;
}

interface MediaReplyResponse {
  success: boolean;
  reply?: string;
  mediaDataUrl?: string;
  mediaType?: string;
  error?: string;
}

async function generateReplyWithMedia(
  request: MediaReplyRequest,
  sendResponse: (response: MediaReplyResponse) => void,
): Promise<void> {
  try {
    const replyResult = await generateReplyText(request);
    if ('error' in replyResult) {
      sendResponse({ error: replyResult.error, success: false });
      return;
    }

    const { headers, reply } = replyResult;

    const imagePrompt =
      request.imagePrompt ||
      `Create a visually engaging image that complements this reply: "${reply.substring(0, 200)}"`;

    const workspace = await requireWorkspace();
    const imageResponse = await workspaceFetch(`${API_BASE}/images`, {
      body: JSON.stringify({
        height: 1024,
        model: 'gpt-image-1',
        outputs: 1,
        text: imagePrompt,
        width: 1024,
      }),
      headers,
      method: 'POST',
    });

    const imageData = await imageResponse.json();
    if (!imageResponse.ok || !imageData.data?.id) {
      sendResponse({
        error: 'Image generation failed, reply generated without media',
        reply,
        success: true,
      });
      return;
    }

    const imageUrl = `${ingredientsEndpoint}/images/${imageData.data.id}`;
    const imageDataUrl = await waitForGeneratedImage(workspace, () =>
      fetchBlobAsDataUrl(imageUrl),
    );

    if (!imageDataUrl) {
      sendResponse({
        error: 'Could not fetch image, reply generated without media',
        reply,
        success: true,
      });
      return;
    }

    sendResponse({
      mediaDataUrl: imageDataUrl,
      mediaType: 'image/png',
      reply,
      success: true,
    });
  } catch (error) {
    sendResponse({
      error:
        error instanceof Error
          ? error.message
          : 'Failed to generate reply with media',
      success: false,
    });
  }
}

/**
 * Fetch a URL and convert to data URL (for cross-origin resources)
 * @param maxSizeBytes - Max file size in bytes (default: 50MB for videos)
 */
async function fetchBlobAsDataUrl(
  url: string,
  maxSizeBytes?: number,
): Promise<string | null> {
  try {
    const workspace = await requireWorkspace();
    const response =
      new URL(url).origin === API_ORIGIN
        ? await scopedWorkspaceRequest(url, {}, workspace)
        : await fetch(url, { credentials: 'omit' });
    assertWorkspace(workspace);
    if (!response.ok) {
      return null;
    }

    const blob = await response.blob();
    assertWorkspace(workspace);

    if (maxSizeBytes && blob.size > maxSizeBytes) {
      logger.warn('File too large for data URL, returning null');
      return null;
    }

    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        try {
          assertWorkspace(workspace);
          resolve(reader.result as string);
        } catch {
          resolve(null);
        }
      };
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

const MAX_VIDEO_SIZE_BYTES = 50 * 1024 * 1024; // 50MB

function fetchVideoBlobAsDataUrl(url: string): Promise<string | null> {
  return fetchBlobAsDataUrl(url, MAX_VIDEO_SIZE_BYTES);
}

async function fetchImageAsDataUrl(
  imageUrl: string,
  sendResponse: (response: {
    success: boolean;
    dataUrl?: string;
    error?: string;
  }) => void,
): Promise<void> {
  try {
    const dataUrl = await fetchBlobAsDataUrl(imageUrl);

    if (dataUrl) {
      sendResponse({ dataUrl, success: true });
    } else {
      sendResponse({ error: 'Failed to fetch image', success: false });
    }
  } catch (error) {
    sendResponse({
      error: error instanceof Error ? error.message : 'Failed to fetch image',
      success: false,
    });
  }
}

interface VideoReplyRequest {
  postId: string;
  url: string;
  postContent: string;
  postAuthor: string;
  platform: string;
  videoPrompt?: string;
  duration?: number;
}

interface VideoReplyResponse {
  success: boolean;
  reply?: string;
  mediaDataUrl?: string;
  mediaType?: string;
  videoUrl?: string;
  error?: string;
}

const VIDEO_POLL_INTERVAL_MS = 5000;
const VIDEO_MAX_WAIT_MS = 120000;

async function generateReplyWithVideo(
  request: VideoReplyRequest,
  sendResponse: (response: VideoReplyResponse) => void,
): Promise<void> {
  try {
    const replyResult = await generateReplyText(request);
    if ('error' in replyResult) {
      sendResponse({ error: replyResult.error, success: false });
      return;
    }

    const { headers, reply, token } = replyResult;

    const videoPrompt =
      request.videoPrompt ||
      `Create a short engaging video that complements this reply: "${reply.substring(0, 200)}"`;

    const videoResponse = await workspaceFetch(`${API_BASE}/videos`, {
      body: JSON.stringify({
        duration: request.duration || 5,
        text: videoPrompt,
      }),
      headers,
      method: 'POST',
    });

    const videoData = await videoResponse.json();
    if (!videoResponse.ok || !videoData.data?.id) {
      sendResponse({
        error: 'Video creation failed, reply generated without media',
        reply,
        success: true,
      });
      return;
    }

    const videoUrl = await pollForVideoCompletion(videoData.data.id, token);

    if (videoUrl === 'failed') {
      sendResponse({
        error: 'Video generation failed, reply generated without media',
        reply,
        success: true,
      });
      return;
    }

    if (!videoUrl) {
      sendResponse({
        error: 'Video generation timed out, reply generated without media',
        reply,
        success: true,
      });
      return;
    }

    const videoDataUrl = await fetchVideoBlobAsDataUrl(videoUrl);

    if (!videoDataUrl) {
      sendResponse({
        error:
          'Could not fetch video data, video URL provided for manual download',
        reply,
        success: true,
        videoUrl,
      });
      return;
    }

    sendResponse({
      mediaDataUrl: videoDataUrl,
      mediaType: 'video/mp4',
      reply,
      success: true,
      videoUrl,
    });
  } catch (error) {
    logger.error('Error generating reply with video', error);
    sendResponse({
      error:
        error instanceof Error
          ? error.message
          : 'Failed to generate reply with video',
      success: false,
    });
  }
}

async function pollForVideoCompletion(
  videoId: string,
  token: string,
): Promise<string | null> {
  const startTime = Date.now();

  while (Date.now() - startTime < VIDEO_MAX_WAIT_MS) {
    await new Promise((resolve) => setTimeout(resolve, VIDEO_POLL_INTERVAL_MS));

    const response = await workspaceFetch(`${API_BASE}/videos/${videoId}`, {
      headers: new Headers({ Authorization: `Bearer ${token}` }),
      method: 'GET',
    });

    const data = (await response.json()) as {
      data?: { attributes?: { status?: string; url?: string } };
      message?: string;
    };
    if (!response.ok) throw new Error(data.message || 'Failed to fetch video');
    const attributes = data.data?.attributes;
    if (attributes?.url) {
      return attributes.url;
    }
    if (attributes?.status === IngredientStatus.GENERATED) {
      return `${ingredientsEndpoint}/videos/${videoId}`;
    }
    if (attributes?.status === IngredientStatus.FAILED) {
      return 'failed';
    }
  }

  return null;
}

async function logout(): Promise<void> {
  await authService.clearToken();
}

// === Side Panel Chat Handler Implementations ===

interface ChatCreatePayload {
  platform?: string;
  brandId?: string;
  title?: string;
}

async function handleChatCreateThread(
  payload: ChatCreatePayload,
  sendResponse: SendResponse,
): Promise<void> {
  await executeAuthenticatedRequest<{ data?: { id?: string } }>(
    '/agent/threads',
    {
      body: JSON.stringify({
        brandId: payload.brandId,
        source: 'extension',
        title: payload.title,
      }),
      method: 'POST',
    },
    sendResponse,
    (data) => {
      const threadId = data.data?.id;
      if (threadId) {
        sendResponse({ success: true, threadId });
      } else {
        sendResponse({
          error: 'Failed to create thread',
          success: false,
        });
      }
    },
    'create thread',
  );
}

interface ChatSendMessagePayload {
  artifactReferences?: AgentArtifactReference[];
  threadId: string;
  content: string;
  platform?: string;
  brandId?: string;
  pageContext?: { url?: string; postContent?: string; postAuthor?: string };
}

async function handleChatSendMessage(
  payload: ChatSendMessagePayload,
  sendResponse: SendResponse,
): Promise<void> {
  try {
    const headers = await getAuthHeaders();
    if (!headers) throw new Error('Not authenticated');
    const response = await workspaceFetch(
      `${API_BASE}/agent/threads/${payload.threadId}/turns`,
      {
        body: JSON.stringify({
          artifactReferences: payload.artifactReferences,
          brandId: payload.brandId,
          clientRequestId: crypto.randomUUID(),
          content: payload.content,
          hostSupportsApproval: false,
          pageContext: payload.pageContext?.url
            ? { url: payload.pageContext.url }
            : undefined,
        }),
        headers,
        method: 'POST',
      },
    );
    const acknowledgement = (await response.json()) as {
      executionId?: string;
      message?: string;
    };
    if (!response.ok || !acknowledgement.executionId) {
      throw new Error(acknowledgement.message || 'Failed to start chat turn');
    }
    let afterSequence = 0;
    const startedAt = Date.now();
    while (Date.now() - startedAt < 120_000) {
      const eventsResponse = await workspaceFetch(
        `${API_BASE}/agent/threads/${payload.threadId}/events?afterSequence=${afterSequence}`,
        { headers },
      );
      if (!eventsResponse.ok) {
        const error = (await eventsResponse.json()) as { message?: string };
        throw new Error(error.message || 'Failed to load chat response');
      }
      const events = (await eventsResponse.json()) as Array<{
        runId: string;
        sequence: number;
        type: string;
        occurredAt?: string;
        payload: {
          content?: string;
          messageId?: string;
          error?: string;
          message?: string;
          metadata?: Record<string, unknown>;
        };
      }>;
      for (const event of events) {
        afterSequence = Math.max(afterSequence, event.sequence);
        if (event.runId !== acknowledgement.executionId) continue;
        if (event.type === 'run.failed' || event.type === 'error.raised') {
          throw new Error(
            event.payload.error ||
              event.payload.message ||
              'Chat generation failed',
          );
        }
        if (event.type === 'assistant.finalized') {
          sendResponse({
            success: true,
            message: {
              content: event.payload.content || '',
              id: event.payload.messageId,
              createdAt: event.occurredAt,
              metadata: event.payload.metadata,
            },
          });
          return;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
    throw new Error(
      'The response is still processing. Open Genfeed to continue this conversation.',
    );
  } catch (error) {
    sendError(sendResponse, 'Failed to send chat message', error);
  }
}

interface ChatGetThreadsPayload {
  page?: number;
  limit?: number;
}

async function handleChatGetThreads(
  payload: ChatGetThreadsPayload,
  sendResponse: SendResponse,
): Promise<void> {
  const page = payload.page ?? 1;
  const limit = payload.limit ?? 50;

  await executeAuthenticatedRequest<{
    data?: Array<{ id: string; attributes: Record<string, unknown> }>;
  }>(
    `/agent/threads?page=${page}&limit=${limit}`,
    { method: 'GET' },
    sendResponse,
    (data) => {
      const threads = (data.data ?? []).map((item) => ({
        id: item.id,
        ...item.attributes,
      }));
      sendResponse({ success: true, threads });
    },
    'get threads',
  );
}

interface ChatGetMessagesPayload {
  threadId: string;
  page?: number;
  limit?: number;
}

async function handleChatGetMessages(
  payload: ChatGetMessagesPayload,
  sendResponse: SendResponse,
): Promise<void> {
  const page = payload.page ?? 1;
  const limit = payload.limit ?? 50;

  await executeAuthenticatedRequest<{
    data?: Array<{ id: string; attributes: Record<string, unknown> }>;
  }>(
    `/agent/threads/${payload.threadId}/messages?page=${page}&limit=${limit}`,
    { method: 'GET' },
    sendResponse,
    (data) => {
      const messages = (data.data ?? []).map((item) => ({
        id: item.id,
        ...item.attributes,
      }));
      sendResponse({ messages, success: true });
    },
    'get messages',
  );
}

async function handleGetBrands(sendResponse: SendResponse): Promise<void> {
  try {
    const workspace = await requireWorkspace();
    sendResponse({
      success: true,
      brands: workspace.brands.map((brand) => ({
        ...brand,
        handle: brand.slug,
      })),
    });
  } catch (error) {
    sendError(sendResponse, 'Could not load brands', error);
  }
}

interface GetBrandVoicePayload {
  brandId: string;
}

async function handleGetBrandVoice(
  payload: GetBrandVoicePayload,
  sendResponse: SendResponse,
): Promise<void> {
  try {
    const workspace = await requireWorkspace();
    if (payload.brandId !== workspace.brandId) {
      sendError(sendResponse, 'Select an accessible brand first.');
      return;
    }
    await executeAuthenticatedRequest<{
      data?: Array<{ attributes: { branding?: Record<string, unknown> } }>;
    }>(
      `/contexts?brand=${payload.brandId}`,
      { method: 'GET' },
      sendResponse,
      (data) => {
        assertWorkspace(workspace);
        const knowledgeBase = data.data?.[0];
        if (knowledgeBase?.attributes?.branding) {
          sendResponse({
            brandVoice: knowledgeBase.attributes.branding,
            success: true,
          });
        } else {
          sendResponse({ brandVoice: null, success: true });
        }
      },
      'get brand voice',
    );
  } catch (error) {
    sendError(sendResponse, 'Could not load brand voice', error);
  }
}

interface GetCredentialsPayload {
  brandId: string;
}

async function handleGetCredentials(
  payload: GetCredentialsPayload,
  sendResponse: SendResponse,
): Promise<void> {
  await executeAuthenticatedRequest<{
    data?: Array<{ id: string; attributes: Record<string, unknown> }>;
  }>(
    `/credentials?brandId=${encodeURIComponent(payload.brandId)}`,
    { method: 'GET' },
    sendResponse,
    (data) => {
      const credentials = (data.data ?? []).map((item) => ({
        externalHandle: item.attributes.externalHandle,
        id: item.id,
        isConnected: item.attributes.isConnected,
        platform: item.attributes.platform,
      }));
      sendResponse({ credentials, success: true });
    },
    'get credentials',
  );
}

interface OAuthPayload {
  brandId: string;
  platform: string;
  connectEndpoint: string;
}

async function handleStartOAuth(
  payload: OAuthPayload,
  sendResponse: SendResponse,
): Promise<void> {
  try {
    const headers = await getAuthHeaders();
    if (!headers) {
      sendResponse({ error: 'Not authenticated', success: false });
      return;
    }

    const response = await workspaceFetch(
      `${API_BASE}${payload.connectEndpoint}`,
      {
        body: JSON.stringify({ brandId: payload.brandId }),
        headers,
        method: 'POST',
      },
    );

    const data = await response.json();
    if (!response.ok || !data.url) {
      sendResponse({
        error: data.message || 'Failed to start OAuth',
        success: false,
      });
      return;
    }

    // Open OAuth URL in a new tab
    const tab = await chrome.tabs.create({ url: data.url });

    // Listen for the OAuth callback
    const callbackListener = (
      tabId: number,
      changeInfo: chrome.tabs.OnUpdatedInfo,
      updatedTab: chrome.tabs.Tab,
    ) => {
      if (
        tabId === tab.id &&
        changeInfo.status === 'complete' &&
        updatedTab.url?.includes('oauth/callback')
      ) {
        chrome.tabs.onUpdated.removeListener(callbackListener);

        // Extract tokens from URL
        const url = new URL(updatedTab.url);
        const oauthToken = url.searchParams.get('oauth_token');
        const oauthVerifier = url.searchParams.get('oauth_verifier');
        const code = url.searchParams.get('code');

        // Close the OAuth tab
        chrome.tabs.remove(tabId);

        if (oauthToken && oauthVerifier) {
          // OAuth 1.0 callback (Twitter)
          verifyOAuth(payload, { oauthToken, oauthVerifier }, sendResponse);
        } else if (code) {
          // OAuth 2.0 callback
          verifyOAuth(payload, { code }, sendResponse);
        } else {
          sendResponse({
            error: 'OAuth callback missing tokens',
            success: false,
          });
        }
      }
    };

    chrome.tabs.onUpdated.addListener(callbackListener);

    // Timeout after 5 minutes
    setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(callbackListener);
    }, 300000);
  } catch (error) {
    logger.error('OAuth error', error);
    sendResponse({
      error: error instanceof Error ? error.message : 'OAuth failed',
      success: false,
    });
  }
}

async function verifyOAuth(
  payload: OAuthPayload,
  tokens: Record<string, string>,
  sendResponse: SendResponse,
): Promise<void> {
  const verifyEndpoint = payload.connectEndpoint.replace('/connect', '/verify');

  await executeAuthenticatedRequest(
    verifyEndpoint,
    {
      body: JSON.stringify({ brandId: payload.brandId, ...tokens }),
      method: 'POST',
    },
    sendResponse,
    () => sendResponse({ success: true }),
    `verify ${payload.platform} OAuth`,
  );
}

interface RelayToContentPayload {
  type: string;
  content?: string;
  platform?: string;
}

async function handleRelayToContent(
  payload: RelayToContentPayload,
  sendResponse: SendResponse,
): Promise<void> {
  try {
    const [tab] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });

    if (!tab?.id) {
      sendResponse({ error: 'No active tab found', success: false });
      return;
    }

    chrome.tabs.sendMessage(tab.id, payload, (response) => {
      if (chrome.runtime.lastError) {
        sendResponse({
          error: chrome.runtime.lastError.message,
          success: false,
        });
      } else {
        sendResponse(response ?? { success: true });
      }
    });
  } catch (error) {
    logger.error('Relay to content error', error);
    sendResponse({
      error: error instanceof Error ? error.message : 'Relay failed',
      success: false,
    });
  }
}

// Listen for tab updates to sync authentication state
chrome.tabs.onUpdated.addListener(async (_tabId, changeInfo, tab) => {
  if (changeInfo.status === 'complete' && tab.url) {
    if (isGenfeedAuthUrl(tab.url)) {
      // A closed popup or panel has no receiver. It loads auth on next open.
      try {
        await chrome.runtime.sendMessage({ event: 'checkAuth' });
      } catch (error) {
        if (
          !(
            error instanceof Error &&
            error.message.includes('Receiving end does not exist')
          )
        ) {
          logger.error('Failed to notify extension about auth change', error);
        }
      }
    }
  }
});
