import { MESSAGES_CONVERSATION_QUERY_PARAM } from '@genfeedai/contracts/constants';
import type { SocialConversationModel } from '@genfeedai/models/social/social-conversation.model';
import type { SocialMessageModel } from '@genfeedai/models/social/social-message.model';
import {
  readSelectedIdParam,
  writeSelectedIdParam,
} from '@hooks/ui/use-selected-id-param/use-selected-id-param';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import {
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  MessagesAcknowledgeableCursor,
  MessagesInboxRefreshParts,
  MessagesThreadPage,
  UseMessagesConversationsParams,
} from '@/features/messages/props/messages-conversations.props';
import type { MessagesRealtimeBatch } from '@/features/messages/props/messages-realtime.props';
import {
  EMPTY_MESSAGES_PAGINATION,
  getMessagesErrorMessage,
  isAbortLike,
  type MessagesPaginationState,
} from './messages-page.helpers';
import {
  isUnreadAffectingBatch,
  keepsListPlacement,
  planMessagesRealtimeRefresh,
} from './messages-realtime.helpers';
import { useMessagesRealtime } from './use-messages-realtime';

export type { UseMessagesConversationsParams } from '@/features/messages/props/messages-conversations.props';

/** Transcript pages kept for switching back to a conversation. */
export const MESSAGES_THREAD_CACHE_SIZE = 20;
/** How long a pointer or focus rests on a row before its thread prefetches. */
export const MESSAGES_PREFETCH_INTENT_MS = 120;
const MESSAGES_THREAD_PAGE_SIZE = 50;

export function useMessagesConversations({
  canWrite,
  getMessagesService,
  onSyncResult,
  onUnreadStateChange,
  query,
  requestedConversationId,
  scopedOrganizationId,
}: UseMessagesConversationsParams) {
  const [listedConversations, setListedConversations] = useState<
    SocialConversationModel[]
  >([]);
  // The open conversation when the current inbox page does not list it: a
  // deep link, or a conversation a filter change no longer matches.
  const [pinnedConversation, setPinnedConversation] =
    useState<SocialConversationModel | null>(null);
  // Selection is local state, so a switch renders at once; the address only
  // mirrors it.
  const [selectedId, setSelectedId] = useState<string | null>(
    requestedConversationId,
  );
  const [observedRequestedId, setObservedRequestedId] = useState(
    requestedConversationId,
  );
  const [conversationPagination, setConversationPagination] =
    useState<MessagesPaginationState>(EMPTY_MESSAGES_PAGINATION);
  const [messages, setMessages] = useState<SocialMessageModel[]>([]);
  const [messagePage, setMessagePage] = useState(1);
  const [messagePagination, setMessagePagination] =
    useState<MessagesPaginationState>(EMPTY_MESSAGES_PAGINATION);
  const [isLoadingConversations, setIsLoadingConversations] = useState(true);
  const [isLoadingMessages, setIsLoadingMessages] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [acknowledgeableCursor, setAcknowledgeableCursor] =
    useState<MessagesAcknowledgeableCursor | null>(null);

  // A changed address is navigation the page did not make (Back, a
  // notification link) unless it is the echo of a selection already shown.
  // During rapid switching an older echo can land after a newer selection, so
  // an id is followed only while the live address still names it.
  if (requestedConversationId !== observedRequestedId) {
    setObservedRequestedId(requestedConversationId);
    if (
      requestedConversationId &&
      requestedConversationId !== selectedId &&
      isLiveConversationParam(requestedConversationId)
    ) {
      setSelectedId(requestedConversationId);
    }
  }

  const conversations = useMemo(
    () =>
      pinnedConversation &&
      !listedConversations.some(
        (conversation) => conversation.id === pinnedConversation.id,
      )
        ? [pinnedConversation, ...listedConversations]
        : listedConversations,
    [listedConversations, pinnedConversation],
  );

  // Read by async work when it starts or settles: the conversation snapshot
  // taken before a transcript request bounds what the transcript is
  // guaranteed to show, and a result for an older selection or query is
  // dropped.
  const conversationsRef = useRef(conversations);
  conversationsRef.current = conversations;
  const listedConversationsRef = useRef(listedConversations);
  listedConversationsRef.current = listedConversations;
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;
  const queryRef = useRef(query);
  queryRef.current = query;
  // When the last applied refresh of the list and of the open thread started
  // (performance.now()), and the refresh in flight: a realtime event received
  // before a refresh started is already in it, so the event does not fetch
  // the same thing a second time.
  const listFreshAsOfRef = useRef(Number.NEGATIVE_INFINITY);
  const threadFreshAsOfRef = useRef(Number.NEGATIVE_INFINITY);
  const refreshInFlightRef = useRef<{
    promise: Promise<void>;
    startedAt: number;
  } | null>(null);
  // Transcript pages already loaded (least recently stored first), so a
  // conversation opened again shows at once while it revalidates; and the
  // prefetches in flight, so a hover and the click after it share a request.
  const threadPagesRef = useRef(new Map<string, MessagesThreadPage>());
  const threadPrefetchesRef = useRef(
    new Map<string, Promise<MessagesThreadPage>>(),
  );
  const prefetchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showThreadPage = useCallback((page: MessagesThreadPage) => {
    const { items, ...pagination } = page.transcript;
    setMessages(items);
    setMessagePagination(pagination);
    setAcknowledgeableCursor(page.cursor);
  }, []);

  const replaceConversationRows = useCallback(
    (rows: readonly SocialConversationModel[]) => {
      const byId = new Map(rows.map((row) => [row.id, row]));
      setListedConversations((current) =>
        current.map(
          (conversation) => byId.get(conversation.id) ?? conversation,
        ),
      );
      setPinnedConversation((pinned) =>
        pinned ? (byId.get(pinned.id) ?? pinned) : pinned,
      );
    },
    [],
  );

  const selectConversation = useCallback(
    (conversationId: string | null) => {
      // Applied with the selection, so the new thread's first frame is its
      // cached transcript or the loading state, never the previous thread.
      if (conversationId && conversationId !== selectedIdRef.current) {
        const cached = threadPagesRef.current.get(
          threadPageKey(conversationId, 1),
        );
        if (cached) {
          showThreadPage(cached);
        }
        setIsLoadingMessages(!cached);
      }
      setSelectedId(conversationId);
      writeSelectedIdParam(conversationId, MESSAGES_CONVERSATION_QUERY_PARAM);
    },
    [showThreadPage],
  );

  // The inbox list depends on the query alone: switching conversations never
  // refetches it. Rows stay on screen while a reload is in flight.
  const loadConversations = useCallback(
    async (signal?: AbortSignal) => {
      if (!query) {
        return;
      }
      setIsLoadingConversations(true);
      setLoadError(null);

      try {
        const service = await getMessagesService();
        const result = await service.listPage(query, signal);
        if (signal?.aborted) {
          return;
        }

        const { items, ...pagination } = result;
        const openId = selectedIdRef.current;
        const openConversation = conversationsRef.current.find(
          (conversation) => conversation.id === openId,
        );

        setListedConversations(items);
        setConversationPagination(pagination);
        setPinnedConversation((pinned) => {
          if (
            !openId ||
            items.some((conversation) => conversation.id === openId)
          ) {
            return null;
          }
          return pinned?.id === openId ? pinned : (openConversation ?? null);
        });
        setSelectedId((current) => current ?? items[0]?.id ?? null);
      } catch (err: unknown) {
        if (!isAbortLike(err)) {
          setLoadError(getMessagesErrorMessage(err));
        }
      } finally {
        if (!signal?.aborted) {
          setIsLoadingConversations(false);
        }
      }
    },
    [getMessagesService, query],
  );

  // use-effect-audit: ignore abortable work
  useEffect(() => {
    const controller = new AbortController();
    void loadConversations(controller.signal);
    return () => controller.abort();
  }, [loadConversations]);

  // Reset thread pagination when the selected conversation changes.
  useResetOnChange([selectedId], () => {
    setMessagePage(1);
  });

  // use-effect-audit: ignore abortable request
  useEffect(() => {
    if (!selectedId) {
      setMessages([]);
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;
    const pageKey = threadPageKey(selectedId, messagePage);
    // A cached page shows at once and revalidates without a loading state.
    const cached = threadPagesRef.current.get(pageKey);
    if (cached) {
      showThreadPage(cached);
    }
    setIsLoadingMessages(!cached);
    setLoadError(null);
    const knownConversation = conversationsRef.current.find(
      (conversation) => conversation.id === selectedId,
    );

    const loadThread = async (): Promise<MessagesThreadPage | null> => {
      const prefetched = await threadPrefetchesRef.current
        .get(pageKey)
        ?.catch(() => null);
      if (prefetched) {
        return prefetched;
      }
      const service = await getMessagesService();
      let sequenceBeforeTranscript = knownConversation?.inboundSequence;

      if (!knownConversation) {
        let conversation: SocialConversationModel;
        try {
          conversation = await service.getConversation(selectedId, signal);
        } catch (lookupError: unknown) {
          if (signal.aborted || isAbortLike(lookupError)) {
            return null;
          }
          // The address named a conversation this inbox cannot open.
          writeSelectedIdParam(null, MESSAGES_CONVERSATION_QUERY_PARAM);
          setSelectedId((current) =>
            current === selectedId
              ? (conversationsRef.current[0]?.id ?? null)
              : current,
          );
          return null;
        }
        if (signal.aborted) {
          return null;
        }
        setPinnedConversation(conversation);
        sequenceBeforeTranscript = conversation.inboundSequence;
      }

      const transcript = await service.listMessagesPage(
        selectedId,
        { limit: MESSAGES_THREAD_PAGE_SIZE, page: messagePage },
        signal,
      );
      const page = {
        cursor: toAcknowledgeableCursor(selectedId, sequenceBeforeTranscript),
        transcript,
      };
      rememberThreadPage(threadPagesRef.current, pageKey, page);
      return page;
    };

    loadThread()
      .then((page) => {
        if (page && !signal.aborted) {
          showThreadPage(page);
        }
      })
      .catch((err: unknown) => {
        // A failed revalidation keeps the cached transcript on screen.
        if (!isAbortLike(err) && !cached) {
          setLoadError(getMessagesErrorMessage(err));
        }
      })
      .finally(() => {
        if (!signal.aborted) {
          setIsLoadingMessages(false);
        }
      });

    return () => controller.abort();
  }, [getMessagesService, messagePage, selectedId, showThreadPage]);

  const fetchInbox = useCallback(
    async (
      startedAt: number,
      { isList, isThread }: MessagesInboxRefreshParts,
    ) => {
      if (!query) {
        return;
      }
      const threadId = isThread ? selectedId : null;
      const service = await getMessagesService();
      // The list loads alongside the thread. Within the thread the fresh
      // conversation is read before its transcript, so the transcript is
      // guaranteed to contain every reply up to that conversation's
      // inboundSequence — the cursor this refresh may acknowledge.
      const [listResult, threadResult] = await Promise.all([
        isList ? service.listPage(query) : null,
        threadId
          ? service.getConversation(threadId).then(async (conversation) => ({
              conversation,
              transcript: await service.listMessagesPage(threadId, {
                limit: MESSAGES_THREAD_PAGE_SIZE,
                page: messagePage,
              }),
            }))
          : null,
      ]);
      const threadPage =
        threadResult && threadId
          ? {
              cursor: toAcknowledgeableCursor(
                threadId,
                threadResult.conversation.inboundSequence,
              ),
              transcript: threadResult.transcript,
            }
          : null;
      // Kept even when stale for the screen: it is still that thread's
      // freshest page for the next time it opens.
      if (threadPage && threadId) {
        rememberThreadPage(
          threadPagesRef.current,
          threadPageKey(threadId, messagePage),
          threadPage,
        );
      }
      // A switch or a filter change while this ran makes the result stale.
      if (selectedIdRef.current !== selectedId || queryRef.current !== query) {
        return;
      }

      if (isList) {
        listFreshAsOfRef.current = Math.max(
          listFreshAsOfRef.current,
          startedAt,
        );
      }
      if (isThread) {
        threadFreshAsOfRef.current = Math.max(
          threadFreshAsOfRef.current,
          startedAt,
        );
      }
      const freshConversation = threadResult?.conversation ?? null;
      startTransition(() => {
        if (listResult) {
          const { items, ...nextConversationPagination } = listResult;
          // The fresh conversation replaces its row in place, so the list
          // keeps the server's order.
          setListedConversations(
            freshConversation
              ? items.map((conversation) =>
                  conversation.id === freshConversation.id
                    ? freshConversation
                    : conversation,
                )
              : items,
          );
          setPinnedConversation((pinned) => {
            const open = isThread ? freshConversation : pinned;
            return open &&
              !items.some((conversation) => conversation.id === open.id)
              ? open
              : null;
          });
          setConversationPagination(nextConversationPagination);
        } else if (freshConversation) {
          replaceConversationRows([freshConversation]);
        }
        if (threadPage) {
          showThreadPage(threadPage);
        }
      });
    },
    [
      getMessagesService,
      messagePage,
      query,
      replaceConversationRows,
      selectedId,
      showThreadPage,
    ],
  );

  const refreshInbox = useCallback(
    (parts: MessagesInboxRefreshParts) => {
      const startedAt = performance.now();
      const inFlight = {
        promise: fetchInbox(startedAt, parts),
        startedAt,
      };
      refreshInFlightRef.current = inFlight;
      inFlight.promise
        .finally(() => {
          if (refreshInFlightRef.current === inFlight) {
            refreshInFlightRef.current = null;
          }
        })
        .catch(() => {
          // The caller handles the failure.
        });
      return inFlight.promise;
    },
    [fetchInbox],
  );

  const refreshSelectedThread = useCallback(
    () => refreshInbox({ isList: true, isThread: true }),
    [refreshInbox],
  );

  // Refetches shown conversations one by one and replaces their rows in
  // place. A row that moved or no longer matches the filters, or one that
  // could not be read, reloads the list instead.
  const refreshConversationRows = useCallback(
    async (conversationIds: readonly string[]) => {
      const rowQuery = queryRef.current;
      if (!rowQuery) {
        return;
      }
      const startedAt = performance.now();
      const service = await getMessagesService();
      const results = await Promise.allSettled(
        conversationIds.map((conversationId) =>
          service.getConversation(conversationId),
        ),
      );
      if (
        queryRef.current !== rowQuery ||
        listFreshAsOfRef.current >= startedAt
      ) {
        return;
      }

      const rows: SocialConversationModel[] = [];
      for (const result of results) {
        if (result.status === 'rejected') {
          await refreshInbox({ isList: true, isThread: false });
          return;
        }
        rows.push(result.value);
      }
      const listed = listedConversationsRef.current;
      const isPlacementKept = rows.every((row) => {
        const previous = listed.find(
          (conversation) => conversation.id === row.id,
        );
        return !previous || keepsListPlacement(rowQuery, previous, row);
      });
      if (!isPlacementKept) {
        await refreshInbox({ isList: true, isThread: false });
        return;
      }
      startTransition(() => {
        replaceConversationRows(rows);
      });
    },
    [getMessagesService, refreshInbox, replaceConversationRows],
  );

  // Loads the first transcript page of a listed conversation the pointer or
  // focus rests on. Its read cursor is the listed row's, read before the
  // transcript is requested, like an opened thread's.
  const prefetchThread = useCallback(
    (conversationId: string) => {
      const pageKey = threadPageKey(conversationId, 1);
      const listed = conversationsRef.current.find(
        (conversation) => conversation.id === conversationId,
      );
      if (
        !listed ||
        threadPagesRef.current.has(pageKey) ||
        threadPrefetchesRef.current.has(pageKey)
      ) {
        return;
      }
      const sequenceBeforeTranscript = listed.inboundSequence;
      const request = getMessagesService()
        .then((service) =>
          service.listMessagesPage(conversationId, {
            limit: MESSAGES_THREAD_PAGE_SIZE,
            page: 1,
          }),
        )
        .then((transcript) => {
          const page = {
            cursor: toAcknowledgeableCursor(
              conversationId,
              sequenceBeforeTranscript,
            ),
            transcript,
          };
          rememberThreadPage(threadPagesRef.current, pageKey, page);
          return page;
        });
      threadPrefetchesRef.current.set(pageKey, request);
      request
        .catch(() => {
          // Opening the conversation loads it again.
        })
        .finally(() => {
          if (threadPrefetchesRef.current.get(pageKey) === request) {
            threadPrefetchesRef.current.delete(pageKey);
          }
        });
    },
    [getMessagesService],
  );

  // A row's pointer or focus intent; null when it leaves. Only the latest
  // intent waits, so sweeping across the list fetches nothing.
  const prefetchConversation = useCallback(
    (conversationId: string | null) => {
      if (prefetchTimerRef.current !== null) {
        clearTimeout(prefetchTimerRef.current);
        prefetchTimerRef.current = null;
      }
      if (!conversationId || conversationId === selectedIdRef.current) {
        return;
      }
      prefetchTimerRef.current = setTimeout(() => {
        prefetchTimerRef.current = null;
        prefetchThread(conversationId);
      }, MESSAGES_PREFETCH_INTENT_MS);
    },
    [prefetchThread],
  );

  const selectedConversation = useMemo(
    () =>
      selectedId
        ? (conversations.find(
            (conversation) => conversation.id === selectedId,
          ) ?? null)
        : null,
    [conversations, selectedId],
  );
  const selectedUnreadCount = selectedConversation?.unreadCount ?? 0;
  const acknowledgeableSequence =
    acknowledgeableCursor?.conversationId === selectedId
      ? acknowledgeableCursor.inboundSequence
      : undefined;

  // Opening a thread reads it through the transcript actually loaded: a
  // receipt response may report newer replies, but those stay unread until a
  // transcript that contains them has been fetched.
  // use-effect-audit: ignore abortable request
  useEffect(() => {
    if (
      !canWrite ||
      !selectedId ||
      selectedUnreadCount <= 0 ||
      acknowledgeableSequence === undefined
    ) {
      return;
    }

    const controller = new AbortController();
    getMessagesService()
      .then((service) =>
        service.markRead(
          selectedId,
          acknowledgeableSequence,
          controller.signal,
        ),
      )
      .then((readConversation) => {
        if (controller.signal.aborted) {
          return;
        }
        setListedConversations((current) =>
          current.map((conversation) =>
            conversation.id === readConversation.id
              ? readConversation
              : conversation,
          ),
        );
        setPinnedConversation((pinned) =>
          pinned?.id === readConversation.id ? readConversation : pinned,
        );
        onUnreadStateChange?.();
      })
      .catch(() => {
        // A failed read receipt must not blank the thread; reopening the
        // thread retries it.
      });

    return () => controller.abort();
  }, [
    acknowledgeableSequence,
    canWrite,
    getMessagesService,
    onUnreadStateChange,
    selectedId,
    selectedUnreadCount,
  ]);

  // A realtime batch fetches only what it changed: a shown row, the open
  // thread, or the list when rows may have moved. An explicit refresh (after
  // an action) usually lands just before its own realtime echo; the echo then
  // reuses it instead of fetching again.
  const handleRealtimeRefresh = useCallback(
    async (batch: MessagesRealtimeBatch) => {
      forgetChangedThreadPages(threadPagesRef.current, batch);
      const inFlight = refreshInFlightRef.current;
      if (inFlight && inFlight.startedAt >= batch.receivedAt) {
        await inFlight.promise.catch(() => undefined);
      }

      const realtimeQuery = queryRef.current;
      if (realtimeQuery) {
        const plan = planMessagesRealtimeRefresh(batch, {
          query: realtimeQuery,
          selectedId: selectedIdRef.current,
          shownIds: new Set(
            conversationsRef.current.map((conversation) => conversation.id),
          ),
        });
        const isListFresh = listFreshAsOfRef.current >= batch.receivedAt;
        const isList = plan.isListReload && !isListFresh;
        const isThread =
          plan.isThreadRefresh && threadFreshAsOfRef.current < batch.receivedAt;

        await Promise.all([
          isList || isThread ? refreshInbox({ isList, isThread }) : null,
          plan.rowIds.length > 0 && !isListFresh
            ? refreshConversationRows(plan.rowIds)
            : null,
        ]);
      }

      if (isUnreadAffectingBatch(batch)) {
        onUnreadStateChange?.();
      }
    },
    [onUnreadStateChange, refreshConversationRows, refreshInbox],
  );

  const organizationId =
    scopedOrganizationId ||
    selectedConversation?.organizationId ||
    conversations[0]?.organizationId;

  const connectionState = useMessagesRealtime({
    onRefresh: handleRealtimeRefresh,
    onSyncResult,
    organizationId,
  });

  return {
    conversationPagination,
    conversations,
    isLoadingConversations,
    isLoadingMessages,
    // While connected, background sync results arrive as realtime events.
    isRealtimeConnected: connectionState === 'connected',
    loadConversations,
    loadError,
    messagePage,
    messagePagination,
    messages,
    organizationId,
    prefetchConversation,
    refreshSelectedThread,
    selectConversation,
    selectedConversation,
    selectedId,
    setLoadError,
    setMessagePage,
  };
}

/**
 * Whether the live address still names this conversation. Without a window
 * (server render) the router's search params are the address.
 */
function isLiveConversationParam(conversationId: string): boolean {
  return (
    typeof window === 'undefined' ||
    readSelectedIdParam(MESSAGES_CONVERSATION_QUERY_PARAM) === conversationId
  );
}

function toAcknowledgeableCursor(
  conversationId: string,
  inboundSequence: number | undefined,
): MessagesAcknowledgeableCursor | null {
  return inboundSequence === undefined
    ? null
    : { conversationId, inboundSequence };
}

function threadPageKey(conversationId: string, page: number): string {
  return `${conversationId}:${page}`;
}

/** Stores a transcript page as the most recent, evicting the oldest over the cap. */
function rememberThreadPage(
  cache: Map<string, MessagesThreadPage>,
  key: string,
  page: MessagesThreadPage,
): void {
  cache.delete(key);
  cache.set(key, page);
  for (const oldest of cache.keys()) {
    if (cache.size <= MESSAGES_THREAD_CACHE_SIZE) {
      break;
    }
    cache.delete(oldest);
  }
}

/**
 * Drops cached transcripts a realtime batch may have changed: every one for an
 * inbox-wide batch, otherwise those of conversations with a message event.
 */
function forgetChangedThreadPages(
  cache: Map<string, MessagesThreadPage>,
  batch: MessagesRealtimeBatch,
): void {
  if (batch.isInboxWide) {
    cache.clear();
    return;
  }
  const changedIds = new Set(
    batch.events
      .filter((event) => event.kind !== 'conversation-updated')
      .map((event) => event.conversationId),
  );
  for (const key of [...cache.keys()]) {
    if (changedIds.has(key.slice(0, key.lastIndexOf(':')))) {
      cache.delete(key);
    }
  }
}
