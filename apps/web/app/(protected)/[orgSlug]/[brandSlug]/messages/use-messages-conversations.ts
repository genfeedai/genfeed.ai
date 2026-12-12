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
  UseMessagesConversationsParams,
} from '@/features/messages/props/messages-conversations.props';
import {
  EMPTY_MESSAGES_PAGINATION,
  getMessagesErrorMessage,
  isAbortLike,
  type MessagesPaginationState,
} from './messages-page.helpers';
import { useMessagesRealtime } from './use-messages-realtime';

export type { UseMessagesConversationsParams } from '@/features/messages/props/messages-conversations.props';

export function useMessagesConversations({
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
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;
  const queryRef = useRef(query);
  queryRef.current = query;
  // When the last applied refresh started (performance.now()), and the one in
  // flight: a realtime event received before a refresh started is already in
  // it, so the event does not fetch everything a second time.
  const freshAsOfRef = useRef(Number.NEGATIVE_INFINITY);
  const refreshInFlightRef = useRef<{
    promise: Promise<void>;
    startedAt: number;
  } | null>(null);

  const selectConversation = useCallback((conversationId: string | null) => {
    setSelectedId(conversationId);
    writeSelectedIdParam(conversationId, MESSAGES_CONVERSATION_QUERY_PARAM);
  }, []);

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
    setIsLoadingMessages(true);
    setLoadError(null);
    const knownConversation = conversationsRef.current.find(
      (conversation) => conversation.id === selectedId,
    );

    const loadThread = async () => {
      const service = await getMessagesService();
      let sequenceBeforeTranscript = knownConversation?.inboundSequence;

      if (!knownConversation) {
        let conversation: SocialConversationModel;
        try {
          conversation = await service.getConversation(selectedId, signal);
        } catch (lookupError: unknown) {
          if (signal.aborted || isAbortLike(lookupError)) {
            return;
          }
          // The address named a conversation this inbox cannot open.
          writeSelectedIdParam(null, MESSAGES_CONVERSATION_QUERY_PARAM);
          setSelectedId((current) =>
            current === selectedId
              ? (conversationsRef.current[0]?.id ?? null)
              : current,
          );
          return;
        }
        if (signal.aborted) {
          return;
        }
        setPinnedConversation(conversation);
        sequenceBeforeTranscript = conversation.inboundSequence;
      }

      const result = await service.listMessagesPage(
        selectedId,
        { limit: 50, page: messagePage },
        signal,
      );
      if (signal.aborted) {
        return;
      }
      const { items: nextMessages, ...pagination } = result;
      setMessages(nextMessages);
      setMessagePagination(pagination);
      setAcknowledgeableCursor(
        toAcknowledgeableCursor(selectedId, sequenceBeforeTranscript),
      );
    };

    loadThread()
      .catch((err: unknown) => {
        if (!isAbortLike(err)) {
          setLoadError(getMessagesErrorMessage(err));
        }
      })
      .finally(() => {
        if (!signal.aborted) {
          setIsLoadingMessages(false);
        }
      });

    return () => controller.abort();
  }, [getMessagesService, messagePage, selectedId]);

  const fetchSelectedThread = useCallback(
    async (startedAt: number) => {
      if (!query) {
        return;
      }
      const service = await getMessagesService();
      // The fresh conversation is read before its transcript, so the transcript
      // is guaranteed to contain every reply up to that conversation's
      // inboundSequence — the cursor this refresh may acknowledge.
      const selectedConversationResult = selectedId
        ? await service.getConversation(selectedId)
        : null;
      const [conversationResult, messageResult] = await Promise.all([
        service.listPage(query),
        selectedId
          ? service.listMessagesPage(selectedId, {
              limit: 50,
              page: messagePage,
            })
          : Promise.resolve(null),
      ]);
      // A switch or a filter change while this ran makes the result stale.
      if (selectedIdRef.current !== selectedId || queryRef.current !== query) {
        return;
      }
      const { items: nextConversations, ...nextConversationPagination } =
        conversationResult;

      freshAsOfRef.current = Math.max(freshAsOfRef.current, startedAt);
      startTransition(() => {
        // The fresh conversation replaces its row in place, so the list keeps
        // the server's order.
        setListedConversations(
          selectedConversationResult
            ? nextConversations.map((conversation) =>
                conversation.id === selectedConversationResult.id
                  ? selectedConversationResult
                  : conversation,
              )
            : nextConversations,
        );
        setPinnedConversation(
          selectedConversationResult &&
            !nextConversations.some(
              (conversation) =>
                conversation.id === selectedConversationResult.id,
            )
            ? selectedConversationResult
            : null,
        );
        setConversationPagination(nextConversationPagination);
        if (messageResult && selectedId) {
          const { items: nextMessages, ...nextMessagePagination } =
            messageResult;
          setMessages(nextMessages);
          setMessagePagination(nextMessagePagination);
          setAcknowledgeableCursor(
            toAcknowledgeableCursor(
              selectedId,
              selectedConversationResult?.inboundSequence,
            ),
          );
        }
      });
    },
    [getMessagesService, messagePage, query, selectedId],
  );

  const refreshSelectedThread = useCallback(() => {
    const startedAt = performance.now();
    const inFlight = {
      promise: fetchSelectedThread(startedAt),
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
  }, [fetchSelectedThread]);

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
    getMessagesService,
    onUnreadStateChange,
    selectedId,
    selectedUnreadCount,
  ]);

  // An explicit refresh (after an action) usually lands just before its own
  // realtime echo; the echo then reuses it instead of fetching again.
  const handleRealtimeRefresh = useCallback(
    async (eventReceivedAt: number) => {
      const inFlight = refreshInFlightRef.current;
      if (inFlight && inFlight.startedAt >= eventReceivedAt) {
        await inFlight.promise.catch(() => undefined);
      }
      if (freshAsOfRef.current < eventReceivedAt) {
        await refreshSelectedThread();
      }
      onUnreadStateChange?.();
    },
    [onUnreadStateChange, refreshSelectedThread],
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
