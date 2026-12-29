'use client';

import { Platform } from '@genfeedai/contracts';
import {
  getCaptionCeiling,
  X_CAPTION_LIMITS,
} from '@genfeedai/contracts/api-types/contracts/channel-caption.contract';
import { measurePlatformText } from '@genfeedai/contracts/api-types/contracts/platform-text-length.contract';
import {
  EMPTY_PAGE_TOTALS,
  ITEMS_PER_PAGE,
} from '@genfeedai/contracts/constants';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { AdminAnnouncementsService } from '@services/admin/announcements.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import SearchField from '@ui/content/search-field/SearchField';
import AdminPageShell from '@ui/layout/admin-page-shell/AdminPageShell';
import HeaderTabs from '@ui/layout/container/header-tabs';
import AutoPagination from '@ui/navigation/pagination/auto-pagination/AutoPagination';
import { Megaphone } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useReducer } from 'react';
import { useAdminSearchParam } from '@/components/content/admin-filters/useAdminSearchParam';
import type {
  AnnouncementComposeFormState,
  AnnouncementsPageProps,
  AnnouncementsPageAction as PageAction,
  AnnouncementsPageState as PageState,
} from '@/features/admin/props/announcements.props';
import { useIsDesktopNavigation } from '@/hooks/ui/use-is-desktop-navigation/use-is-desktop-navigation';
import AnnouncementComposeForm from './announcement-compose-form';
import AnnouncementHistoryList from './announcement-history-list';

const INITIAL_FORM: AnnouncementComposeFormState = {
  body: '',
  discordChannelId: '',
  discordEnabled: true,
  tweetText: '',
  twitterEnabled: false,
};

function pageReducer(state: PageState, action: PageAction): PageState {
  switch (action.type) {
    case 'SET_TAB':
      return {
        ...state,
        activeTab: action.tab,
        isLoadingHistory:
          action.tab === 'history' ? true : state.isLoadingHistory,
      };
    case 'SET_FIELD':
      return {
        ...state,
        form: { ...state.form, [action.field]: action.value },
      };
    case 'SET_SUBMITTING':
      return { ...state, isSubmitting: action.isSubmitting };
    case 'SET_ANNOUNCEMENTS':
      return {
        ...state,
        announcements: action.page.items,
        pageTotals: {
          totalDocs: action.page.total,
          totalPages: action.page.totalPages,
        },
      };
    case 'SET_LOADING_HISTORY':
      return { ...state, isLoadingHistory: action.isLoadingHistory };
    case 'SUBMIT_SUCCESS':
      return {
        ...state,
        form: INITIAL_FORM,
        isLoadingHistory: true,
        activeTab: 'history',
      };
    default:
      return state;
  }
}

export default function AnnouncementsPage({
  defaultTab = 'compose',
}: AnnouncementsPageProps) {
  const [state, dispatch] = useReducer(pageReducer, {
    activeTab: defaultTab,
    form: INITIAL_FORM,
    isSubmitting: false,
    announcements: [],
    pageTotals: EMPTY_PAGE_TOTALS,
    isLoadingHistory: defaultTab === 'history',
  });

  const {
    activeTab,
    form,
    isSubmitting,
    announcements,
    isLoadingHistory,
    pageTotals,
  } = state;
  const currentPage = Number(useSearchParams().get('page')) || 1;
  const searchT = useTranslations('common.adminSearch');
  const translate = useTranslations('pages.adminPlatform.announcements');
  const translateTotal = useTranslations('ui.listTotals');
  const { search, setSearch } = useAdminSearchParam();

  const notificationsService = NotificationsService.getInstance();

  const getAnnouncementsService = useAuthedService((token: string) =>
    AdminAnnouncementsService.getInstance(token),
  );

  const loadHistory = useCallback(
    async (signal: AbortSignal) => {
      try {
        const service = await getAnnouncementsService();
        const data = await service.getAnnouncements(
          {
            limit: ITEMS_PER_PAGE,
            page: currentPage,
            ...(search ? { search } : {}),
          },
          signal,
        );

        if (!signal.aborted) {
          dispatch({ type: 'SET_ANNOUNCEMENTS', page: data });
          logger.info('Announcements loaded', { count: data.items.length });
        }
      } catch (error) {
        if (signal.aborted) {
          return;
        }
        logger.error('Failed to load announcements', error);
        notificationsService.error(translate('notifications.loadFailed'));
      } finally {
        if (!signal.aborted) {
          dispatch({ type: 'SET_LOADING_HISTORY', isLoadingHistory: false });
        }
      }
    },
    [
      currentPage,
      getAnnouncementsService,
      notificationsService,
      search,
      translate,
    ],
  );

  // use-effect-audit: ignore abortable work
  useEffect(() => {
    if (activeTab !== 'history') {
      return;
    }

    const controller = new AbortController();
    loadHistory(controller.signal);

    return () => controller.abort();
  }, [activeTab, loadHistory]);

  const handleTabChange = useCallback((tab: string) => {
    dispatch({ type: 'SET_TAB', tab });
  }, []);

  function handleFieldChange(
    field: keyof AnnouncementComposeFormState,
    value: string | boolean,
  ): void {
    dispatch({ type: 'SET_FIELD', field, value });
  }

  async function handleSubmit(
    e: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    e.preventDefault();

    if (!form.body.trim()) {
      notificationsService.warning(translate('notifications.bodyRequired'));
      return;
    }

    if (!form.discordEnabled && !form.twitterEnabled) {
      notificationsService.warning(translate('notifications.channelRequired'));
      return;
    }

    if (form.discordEnabled && !form.discordChannelId.trim()) {
      notificationsService.warning(
        translate('notifications.discordChannelRequired'),
      );
      return;
    }

    dispatch({ type: 'SET_SUBMITTING', isSubmitting: true });

    try {
      const service = await getAnnouncementsService();

      const announcement = await service.broadcast({
        body: form.body.trim(),
        channels: [
          ...(form.discordEnabled ? (['discord'] as const) : []),
          ...(form.twitterEnabled ? (['twitter'] as const) : []),
        ],
        discordChannelId: form.discordEnabled
          ? form.discordChannelId.trim()
          : undefined,
        tweetText: form.tweetText.trim() || undefined,
      });

      if (announcement.discordStatus === 'failed') {
        notificationsService.error(translate('notifications.discordFailed'));
      } else if (announcement.discordStatus === 'unknown') {
        notificationsService.warning(translate('notifications.discordUnknown'));
      } else {
        notificationsService.success(translate('notifications.published'));
      }
      dispatch({ type: 'SUBMIT_SUCCESS' });

      logger.info('Announcement broadcast finished', {
        discordStatus: announcement.discordStatus,
      });
    } catch (error) {
      logger.error('Failed to broadcast announcement', error);
      notificationsService.error(translate('notifications.publishFailed'));
    } finally {
      dispatch({ type: 'SET_SUBMITTING', isSubmitting: false });
    }
  }

  const tweetCharCount = measurePlatformText(form.tweetText, Platform.TWITTER);
  const tweetOverLimit = tweetCharCount > getCaptionCeiling(X_CAPTION_LIMITS);

  // On a phone the title takes the whole header row, so the tabs sit under it.
  const isDesktopNavigation = useIsDesktopNavigation();
  const tabs = {
    activeTab,
    onTabChange: handleTabChange,
    tabs: [
      { id: 'compose', label: translate('tabs.compose') },
      { id: 'history', label: translate('tabs.history') },
    ],
  };

  return (
    <AdminPageShell
      title={translate('title')}
      icon={Megaphone}
      search={
        activeTab === 'history' ? (
          <SearchField
            ariaLabel={searchT('announcements')}
            onSearch={setSearch}
            placeholder={searchT('announcements')}
            value={search}
          />
        ) : undefined
      }
      tabs={isDesktopNavigation ? tabs : undefined}
    >
      {isDesktopNavigation ? null : <HeaderTabs {...tabs} className="mb-4" />}

      {activeTab === 'compose' && (
        <AnnouncementComposeForm
          form={form}
          isSubmitting={isSubmitting}
          tweetCharCount={tweetCharCount}
          tweetOverLimit={tweetOverLimit}
          onFieldChange={handleFieldChange}
          onSubmit={handleSubmit}
        />
      )}

      {activeTab === 'history' && (
        <>
          <AnnouncementHistoryList
            isLoadingHistory={isLoadingHistory}
            announcements={announcements}
          />
          <div className="mt-4">
            <AutoPagination
              showTotal
              totalLabel={translateTotal('announcements', {
                count: pageTotals.totalDocs,
              })}
              totals={pageTotals}
            />
          </div>
        </>
      )}
    </AdminPageShell>
  );
}
