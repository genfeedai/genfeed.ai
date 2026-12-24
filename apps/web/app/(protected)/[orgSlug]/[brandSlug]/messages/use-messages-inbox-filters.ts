import type {
  SocialAutomationState,
  SocialConversationStatus,
  SocialInboxQuery,
  SocialPlatform,
} from '@genfeedai/contracts/interfaces';
import { useCallback, useMemo, useReducer } from 'react';
import type {
  MessagesInboxFiltersAction,
  MessagesInboxFiltersState,
  UseMessagesInboxFiltersParams,
} from '@/features/messages/props/messages-inbox-filters.props';
import { useDebounce } from '@/hooks/utils/use-debounce/use-debounce';
import type {
  MessagesInboxView,
  MessagesSurface,
} from './messages-conversation-sidebar';
import {
  ALL_BRANDS_FILTER,
  isMessagesStatusTab,
} from './messages-page.helpers';

export type { UseMessagesInboxFiltersParams } from '@/features/messages/props/messages-inbox-filters.props';

/** Typing settles for this long before the inbox list is searched. */
export const MESSAGES_SEARCH_DEBOUNCE_MS = 300;

function createInitialFiltersState({
  brandSlug,
  initialConversationType = 'all',
  initialInboxView = 'inbox',
}: Pick<
  UseMessagesInboxFiltersParams,
  'brandSlug' | 'initialConversationType' | 'initialInboxView'
>): MessagesInboxFiltersState {
  const view = resolveInboxViewStatus(initialInboxView);
  return {
    appliedSearch: '',
    automationState: 'all',
    brandFilterOverride: null,
    brandFilterRouteKey: brandSlug,
    conversationPage: 1,
    conversationType: initialConversationType,
    credentialId: '',
    needsReviewOnly: view.needsReviewOnly,
    platform: 'all',
    search: '',
    status: view.status,
    unreadOnly: view.unreadOnly,
  };
}

function resolveInboxViewStatus(view: MessagesInboxView): {
  needsReviewOnly: boolean;
  status: SocialConversationStatus | 'all';
  unreadOnly: boolean;
} {
  switch (view) {
    case 'all':
      return { needsReviewOnly: false, status: 'all', unreadOnly: false };
    case 'unread':
      return { needsReviewOnly: false, status: 'all', unreadOnly: true };
    case 'review':
      return { needsReviewOnly: true, status: 'all', unreadOnly: false };
    case 'archived':
      return {
        needsReviewOnly: false,
        status: 'archived',
        unreadOnly: false,
      };
    case 'resolved':
      return {
        needsReviewOnly: false,
        status: 'resolved',
        unreadOnly: false,
      };
    default:
      return { needsReviewOnly: false, status: 'open', unreadOnly: false };
  }
}

function messagesInboxFiltersReducer(
  state: MessagesInboxFiltersState,
  action: MessagesInboxFiltersAction,
): MessagesInboxFiltersState {
  switch (action.type) {
    // A new search starts from its first page. The page resets only once the
    // typing settles, so a keystroke on page 2 does not fetch page 1 of the
    // old search first.
    case 'apply-search':
      if (state.appliedSearch === action.search) {
        return state;
      }
      return {
        ...state,
        appliedSearch: action.search,
        conversationPage: 1,
      };
    // Every filter back to its default; the search text and the status tab are
    // kept, since neither is set in the Filters menu.
    case 'clear-filters': {
      const currentView = deriveInboxView(state);
      const view = resolveInboxViewStatus(
        isMessagesStatusTab(currentView) ? currentView : 'inbox',
      );
      return {
        ...state,
        automationState: 'all',
        brandFilterOverride: null,
        conversationPage: 1,
        conversationType: 'all',
        credentialId: '',
        needsReviewOnly: view.needsReviewOnly,
        platform: 'all',
        status: view.status,
        unreadOnly: view.unreadOnly,
      };
    }
    case 'set-platform':
      return {
        ...state,
        conversationPage: 1,
        platform: action.platform,
        credentialId: '',
      };
    case 'set-brand-filter':
      return {
        ...state,
        brandFilterOverride: action.brandFilter,
        credentialId: '',
        conversationPage: 1,
      };
    case 'sync-route-brand':
      if (state.brandFilterRouteKey === action.brandSlug) {
        return state;
      }
      return {
        ...state,
        brandFilterOverride: null,
        brandFilterRouteKey: action.brandSlug,
        credentialId: '',
      };
    case 'set-inbox-view': {
      const next = resolveInboxViewStatus(action.view);
      return {
        ...state,
        conversationPage: 1,
        needsReviewOnly: next.needsReviewOnly,
        status: next.status,
        unreadOnly: next.unreadOnly,
      };
    }
    case 'set-conversation-type':
      return {
        ...state,
        conversationPage: 1,
        conversationType: action.conversationType,
      };
    case 'set-automation-state':
      return {
        ...state,
        automationState: action.automationState,
        conversationPage: 1,
      };
    case 'set-credential-id':
      return {
        ...state,
        conversationPage: 1,
        credentialId: action.credentialId,
      };
    case 'set-search':
      return {
        ...state,
        search: action.search,
      };
    case 'set-conversation-page':
      return {
        ...state,
        conversationPage: Math.max(1, action.page),
      };
    case 'step-conversation-page':
      return {
        ...state,
        conversationPage: Math.max(1, state.conversationPage + action.delta),
      };
    default:
      return state;
  }
}

function deriveInboxView(state: MessagesInboxFiltersState): MessagesInboxView {
  if (state.needsReviewOnly) {
    return 'review';
  }
  if (state.unreadOnly) {
    return 'unread';
  }

  switch (state.status) {
    case 'all':
      return 'all';
    case 'archived':
      return 'archived';
    case 'resolved':
      return 'resolved';
    default:
      return 'inbox';
  }
}

export function useMessagesInboxFilters({
  brandSlug,
  initialConversationType,
  initialInboxView,
  isBrandScopeResolved = true,
  routeBrandId,
}: UseMessagesInboxFiltersParams) {
  const [state, dispatch] = useReducer(
    messagesInboxFiltersReducer,
    { brandSlug, initialConversationType, initialInboxView },
    createInitialFiltersState,
  );

  // Adjust override when the brand URL segment changes (brand ↔ org navigation).
  if (state.brandFilterRouteKey !== brandSlug) {
    dispatch({ brandSlug, type: 'sync-route-brand' });
  }

  const brandFilter =
    state.brandFilterOverride ?? routeBrandId ?? ALL_BRANDS_FILTER;
  const inboxView = useMemo(() => deriveInboxView(state), [state]);
  // A brand route waits for its brand id instead of asking for every brand
  // first and throwing that answer away.
  const isQueryReady =
    !brandSlug ||
    Boolean(routeBrandId) ||
    state.brandFilterOverride !== null ||
    isBrandScopeResolved;
  const settledSearch = useDebounce(
    state.search.trim(),
    MESSAGES_SEARCH_DEBOUNCE_MS,
  );
  if (state.appliedSearch !== settledSearch) {
    dispatch({ search: settledSearch, type: 'apply-search' });
  }
  const {
    appliedSearch,
    automationState,
    conversationPage,
    conversationType,
    needsReviewOnly,
    platform,
    status,
    unreadOnly,
  } = state;
  const credentialId = state.credentialId.trim();

  // Keyed on the values it sends, so a keystroke the search has not applied
  // yet keeps the same query object and does not reload the list.
  const query = useMemo((): SocialInboxQuery | null => {
    if (!isQueryReady) {
      return null;
    }
    const isOrgWideBrandFilter = brandFilter === ALL_BRANDS_FILTER;

    return {
      limit: 50,
      page: conversationPage,
      ...(conversationType !== 'all' ? { conversationType } : {}),
      // Org-scoped Messages must not inherit a stale session brand.
      ...(isOrgWideBrandFilter
        ? { allBrands: true }
        : { brandId: brandFilter }),
      ...(platform !== 'all' ? { platform } : {}),
      ...(status !== 'all' ? { status } : {}),
      ...(automationState !== 'all' ? { automationState } : {}),
      ...(unreadOnly ? { unread: true } : {}),
      ...(needsReviewOnly ? { needsReview: true } : {}),
      ...(credentialId ? { credentialId } : {}),
      ...(appliedSearch ? { search: appliedSearch } : {}),
    };
  }, [
    appliedSearch,
    automationState,
    brandFilter,
    conversationPage,
    conversationType,
    credentialId,
    isQueryReady,
    needsReviewOnly,
    platform,
    status,
    unreadOnly,
  ]);

  const clearFilters = useCallback(() => {
    dispatch({ type: 'clear-filters' });
  }, []);

  const setPlatform = useCallback((platform: SocialPlatform | 'all') => {
    dispatch({ platform, type: 'set-platform' });
  }, []);

  const setBrandFilter = useCallback((nextBrandFilter: string) => {
    dispatch({ brandFilter: nextBrandFilter, type: 'set-brand-filter' });
  }, []);

  const setInboxView = useCallback((view: MessagesInboxView) => {
    dispatch({ type: 'set-inbox-view', view });
  }, []);

  const setConversationType = useCallback(
    (conversationType: MessagesSurface) => {
      dispatch({ conversationType, type: 'set-conversation-type' });
    },
    [],
  );

  const setAutomationState = useCallback(
    (automationState: SocialAutomationState | 'all') => {
      dispatch({ automationState, type: 'set-automation-state' });
    },
    [],
  );

  const setCredentialId = useCallback((credentialId: string) => {
    dispatch({ credentialId, type: 'set-credential-id' });
  }, []);

  const setSearch = useCallback((search: string) => {
    dispatch({ search, type: 'set-search' });
  }, []);

  const setConversationPage = useCallback((page: number) => {
    dispatch({ page, type: 'set-conversation-page' });
  }, []);

  const stepConversationPage = useCallback((delta: number) => {
    dispatch({ delta, type: 'step-conversation-page' });
  }, []);

  return {
    automationState: state.automationState,
    brandFilter,
    clearFilters,
    conversationPage: state.conversationPage,
    conversationType: state.conversationType,
    credentialId: state.credentialId,
    inboxView,
    platform: state.platform,
    query,
    search: state.search,
    setAutomationState,
    setBrandFilter,
    setConversationPage,
    setConversationType,
    setCredentialId,
    setInboxView,
    setPlatform,
    setSearch,
    stepConversationPage,
  };
}
