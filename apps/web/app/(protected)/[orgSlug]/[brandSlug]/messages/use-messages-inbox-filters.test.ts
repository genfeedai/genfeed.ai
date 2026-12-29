import { SocialConversationType } from '@genfeedai/contracts';
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ALL_BRANDS_FILTER } from './messages-page.helpers';
import {
  MESSAGES_SEARCH_DEBOUNCE_MS,
  useMessagesInboxFilters,
} from './use-messages-inbox-filters';

describe('useMessagesInboxFilters', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('seeds brand filter from the route brand and builds the list query', () => {
    const { result } = renderHook(() =>
      useMessagesInboxFilters({
        brandSlug: 'demo',
        routeBrandId: 'brand-1',
      }),
    );

    expect(result.current.brandFilter).toBe('brand-1');
    expect(result.current.inboxView).toBe('inbox');
    expect(result.current.conversationType).toBe('all');
    expect(result.current.query).toEqual({
      brandId: 'brand-1',
      limit: 50,
      page: 1,
      status: 'open',
    });
  });

  it('seeds the status view from ?status= and narrows the list query', () => {
    const { result } = renderHook(() =>
      useMessagesInboxFilters({
        brandSlug: 'demo',
        initialInboxView: 'unread',
        routeBrandId: 'brand-1',
      }),
    );

    expect(result.current.inboxView).toBe('unread');
    expect(result.current.query).toMatchObject({ unread: true });
  });

  it('seeds the type filter from a deep link (#5502)', () => {
    const { result } = renderHook(() =>
      useMessagesInboxFilters({
        brandSlug: 'demo',
        initialConversationType: SocialConversationType.REPLY,
        routeBrandId: 'brand-1',
      }),
    );

    expect(result.current.conversationType).toBe(SocialConversationType.REPLY);
    expect(result.current.query).toMatchObject({
      conversationType: SocialConversationType.REPLY,
    });
  });

  it('switches cohesive inbox view filters in one update', () => {
    const { result } = renderHook(() =>
      useMessagesInboxFilters({
        brandSlug: undefined,
        routeBrandId: undefined,
      }),
    );

    act(() => {
      result.current.setInboxView('review');
    });

    expect(result.current.inboxView).toBe('review');
    expect(result.current.query).toEqual({
      allBrands: true,
      limit: 50,
      needsReview: true,
      page: 1,
    });
  });

  it('switches inbox surface without discarding the status view', () => {
    const { result } = renderHook(() =>
      useMessagesInboxFilters({
        brandSlug: 'demo',
        routeBrandId: 'brand-1',
      }),
    );

    act(() => {
      result.current.setInboxView('review');
      result.current.stepConversationPage(2);
    });

    expect(result.current.conversationPage).toBe(3);

    act(() => {
      result.current.setConversationType(SocialConversationType.DM);
    });

    expect(result.current.conversationType).toBe(SocialConversationType.DM);
    expect(result.current.inboxView).toBe('review');
    // A surface switch lands on a different list, so paging starts over.
    expect(result.current.conversationPage).toBe(1);
    expect(result.current.query).toEqual({
      brandId: 'brand-1',
      conversationType: SocialConversationType.DM,
      limit: 50,
      needsReview: true,
      page: 1,
    });
  });

  it('resets page and brand override when the route brand segment changes', () => {
    const { result, rerender } = renderHook(
      ({ brandSlug, routeBrandId }) =>
        useMessagesInboxFilters({ brandSlug, routeBrandId }),
      {
        initialProps: {
          brandSlug: 'demo' as string | undefined,
          routeBrandId: 'brand-1' as string | undefined,
        },
      },
    );

    act(() => {
      result.current.setBrandFilter(ALL_BRANDS_FILTER);
      result.current.stepConversationPage(1);
    });

    expect(result.current.brandFilter).toBe(ALL_BRANDS_FILTER);
    expect(result.current.conversationPage).toBe(2);

    rerender({ brandSlug: 'other', routeBrandId: 'brand-2' });

    expect(result.current.brandFilter).toBe('brand-2');
    // Route brand sync clears override only; page is independent.
    expect(result.current.conversationPage).toBe(2);
  });

  it('clears the selected account when its brand or platform scope changes', () => {
    const { result, rerender } = renderHook(
      ({ brandSlug, routeBrandId }) =>
        useMessagesInboxFilters({ brandSlug, routeBrandId }),
      { initialProps: { brandSlug: 'demo', routeBrandId: 'brand-1' } },
    );
    act(() => result.current.setCredentialId('instagram-account'));
    act(() => result.current.setPlatform('youtube'));
    expect(result.current.credentialId).toBe('');
    expect(result.current.query?.credentialId).toBeUndefined();
    act(() => result.current.setCredentialId('youtube-account'));
    act(() => result.current.setBrandFilter('brand-2'));
    expect(result.current.credentialId).toBe('');
    act(() => result.current.setCredentialId('other-account'));
    rerender({ brandSlug: 'another', routeBrandId: 'brand-3' });
    expect(result.current.credentialId).toBe('');
  });

  it('resets conversation page once the search settles, not while typing', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() =>
      useMessagesInboxFilters({
        brandSlug: 'demo',
        routeBrandId: 'brand-1',
      }),
    );

    act(() => {
      result.current.stepConversationPage(2);
    });
    const pageThreeQuery = result.current.query;
    act(() => {
      result.current.setSearch('launch');
    });

    // Typing does not ask for page 1 of the old search first.
    expect(result.current.conversationPage).toBe(3);
    expect(result.current.query).toBe(pageThreeQuery);

    act(() => {
      vi.advanceTimersByTime(MESSAGES_SEARCH_DEBOUNCE_MS);
    });

    expect(result.current.conversationPage).toBe(1);
    expect(result.current.query).toMatchObject({
      brandId: 'brand-1',
      page: 1,
      search: 'launch',
    });
  });

  it('keeps the same query while typing and searches once typing settles', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() =>
      useMessagesInboxFilters({
        brandSlug: 'demo',
        routeBrandId: 'brand-1',
      }),
    );
    const initialQuery = result.current.query;

    for (const search of ['l', 'la', 'lau', 'laun', 'launch ']) {
      act(() => {
        result.current.setSearch(search);
      });
      act(() => {
        vi.advanceTimersByTime(MESSAGES_SEARCH_DEBOUNCE_MS - 1);
      });
      expect(result.current.search).toBe(search);
      expect(result.current.query).toBe(initialQuery);
    }

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.query).toEqual({
      brandId: 'brand-1',
      limit: 50,
      page: 1,
      search: 'launch',
      status: 'open',
    });
  });

  it('builds no query on a brand route until the brand scope resolves', () => {
    const initialProps: {
      isBrandScopeResolved: boolean;
      routeBrandId: string | undefined;
    } = { isBrandScopeResolved: false, routeBrandId: undefined };
    const { rerender, result } = renderHook(
      (props: typeof initialProps) =>
        useMessagesInboxFilters({ brandSlug: 'demo', ...props }),
      { initialProps },
    );

    expect(result.current.query).toBeNull();

    rerender({ isBrandScopeResolved: true, routeBrandId: 'brand-1' });
    expect(result.current.query).toEqual({
      brandId: 'brand-1',
      limit: 50,
      page: 1,
      status: 'open',
    });
  });

  it('builds the org-wide query at once on the org route', () => {
    const { result } = renderHook(() =>
      useMessagesInboxFilters({
        brandSlug: undefined,
        isBrandScopeResolved: false,
        routeBrandId: undefined,
      }),
    );

    expect(result.current.query).toMatchObject({ allBrands: true });
  });

  it('clears every filter back to its default and keeps the search', () => {
    const { result } = renderHook(() =>
      useMessagesInboxFilters({
        brandSlug: 'demo',
        initialConversationType: SocialConversationType.DM,
        initialInboxView: 'archived',
        routeBrandId: 'brand-1',
      }),
    );

    act(() => {
      result.current.setBrandFilter('brand-2');
      result.current.setPlatform('youtube');
      result.current.setAutomationState('automated');
      result.current.setCredentialId('youtube-account');
      result.current.stepConversationPage(1);
      result.current.setSearch('launch');
    });
    act(() => {
      result.current.clearFilters();
    });

    expect(result.current).toMatchObject({
      automationState: 'all',
      brandFilter: 'brand-1',
      conversationPage: 1,
      conversationType: 'all',
      credentialId: '',
      inboxView: 'inbox',
      platform: 'all',
      search: 'launch',
    });
  });

  it('keeps the selected status tab when the filters are cleared', () => {
    const { result } = renderHook(() =>
      useMessagesInboxFilters({
        brandSlug: 'demo',
        initialInboxView: 'unread',
        routeBrandId: 'brand-1',
      }),
    );
    act(() => result.current.setPlatform('instagram'));
    act(() => result.current.clearFilters());

    expect(result.current).toMatchObject({
      inboxView: 'unread',
      platform: 'all',
    });
    expect(result.current.query).toMatchObject({ unread: true });
  });
});
