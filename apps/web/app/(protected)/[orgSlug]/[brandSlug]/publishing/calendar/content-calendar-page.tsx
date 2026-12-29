'use client';

import { usePostsLayout } from '@contexts/posts/posts-layout-context';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import {
  useConfirmModal,
  usePostRepurposeModal,
} from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import {
  ButtonSize,
  ButtonVariant,
  ModalEnum,
  ReleaseStatus,
} from '@genfeedai/contracts';
import { createArtifactEditorRoute } from '@genfeedai/contracts/constants';
import type { ICalendarSlot } from '@genfeedai/contracts/interfaces';
import { useSettingsModalHref } from '@genfeedai/hooks/navigation/use-settings-href';
import { getPublishingPostHref } from '@helpers/content/posts.helper';
import { getBrowserTimezone } from '@helpers/formatting/timezone/timezone.helper';
import { openModal } from '@helpers/ui/modal/modal.helper';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { usePrefetchOnIntent } from '@hooks/navigation/use-prefetch-on-intent/use-prefetch-on-intent';
import { PostingCadencesService } from '@services/content/posting-cadences.service';
import { PostsService } from '@services/content/posts.service';
import { ReleaseGroupsService } from '@services/content/release-groups.service';
import { NotificationsService } from '@services/core/notifications.service';
import SubbarOverflowMenu from '@ui/layout/subbar-overflow-menu/SubbarOverflowMenu';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { FileText, Repeat } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { LazyModalArticle } from '@/components/lazy/modal/LazyModal';
import ContentCalendar from '@/features/posts/components/calendar/content-calendar/ContentCalendar';
import type { ContentCalendarPageProps } from '@/features/posts/props/content-calendar-controller.props';
import type { ContentCalendarItem } from '@/features/posts/props/content-calendar-page.props';
import ReleaseDetailDrawer from '@/features/posts/release/release-detail-drawer';
import CalendarRepublishDialog, {
  CALENDAR_REPUBLISH_ACTION,
} from '@/features/posts/shared/calendar-republish-dialog';
import { releaseTargets } from '@/features/posts/shared/release-status.helpers';
import { useIsDesktopNavigation } from '@/hooks/ui/use-is-desktop-navigation/use-is-desktop-navigation';
import { useCalendarWeekRange } from '@/hooks/utils/use-calendar-week-range/use-calendar-week-range';
import type {
  CalendarToolbar,
  CalendarViewKey,
} from '@/props/components/calendar.props';
import type { ReleaseCalendarFilters as ReleaseFilters } from '@/props/publisher/release-calendar.props';
import CadenceFormSheet from './cadence-form-sheet';
import { isMissingCalendarSlot } from './calendar-day-aggregate';
import CalendarEventPreview from './calendar-event-preview';
import { CALENDAR_POST_PARAM } from './calendar-selection-url';
import CalendarSlotPanel from './calendar-slot-panel';
import { buildContentCalendarItems } from './content-calendar-items';
import EvergreenSeriesControls from './evergreen-series-controls';
import ReleaseCalendarFilters, {
  EMPTY_RELEASE_CALENDAR_FILTERS,
} from './release-calendar-filters';
import { useCalendarBulkGeneration } from './use-calendar-bulk-generation';
import { useCalendarChannelOptions } from './use-calendar-channel-options';
import { useCalendarEventPresentation } from './use-calendar-event-presentation';
import { useCalendarReleaseActions } from './use-calendar-release-actions';
import { useCalendarSlotActions } from './use-calendar-slot-actions';
import { useContentCalendarData } from './use-content-calendar-data';

export default function ContentCalendarPage({
  campaignId,
  embedded = false,
}: ContentCalendarPageProps = {}): React.JSX.Element {
  const searchParams = useSearchParams();
  const globalFilterQuery = embedded ? searchParams.toString() : '';
  const { brandId, credentials, selectedBrand } = useBrand();
  const { push } = useRouter();
  const { href } = useOrgUrl();
  const settingsModalHref = useSettingsModalHref();
  const getIntentProps = usePrefetchOnIntent();
  const translate = useTranslations('pages.publishing.calendar');
  const { openConfirm } = useConfirmModal();

  const notificationsService = useMemo(
    () => NotificationsService.getInstance(),
    [],
  );

  const getReleaseGroupsService = useAuthedService((token: string) =>
    ReleaseGroupsService.getInstance(token),
  );

  const getPostingCadencesService = useAuthedService((token: string) =>
    PostingCadencesService.getInstance(token),
  );

  const getPostsService = useAuthedService((token: string) =>
    PostsService.getInstance(token),
  );

  const { openPostRepurposeModal } = usePostRepurposeModal();

  const [selectedSlot, setSelectedSlot] = useState<ICalendarSlot | null>(null);
  const [filters, setFilters] = useState<ReleaseFilters>(
    EMPTY_RELEASE_CALENDAR_FILTERS,
  );
  const [calendarView, setCalendarView] = useState<CalendarViewKey>('week');
  const [dateRange, setDateRange] = useCalendarWeekRange();

  const defaultCredentialId = credentials[0]?.id ?? '';
  const {
    articles,
    newsletters,
    spacingByRelease,
    releases,
    setReleases,
    slots,
    setSlots,
    cadences,
    setCadences,
    reload,
    isLoading,
  } = useContentCalendarData({
    brandId,
    campaignId,
    dateRange,
    filters,
    notificationsService,
  });
  const {
    selectedRelease,
    setSelectedReleaseId,
    pendingAction,
    pendingDrop,
    pendingDropAction,
    drawerError,
    setDrawerError,
    handleEventDrop,
    handleCancelPendingDrop,
    handleRepublishDrop,
    handleChangeCampaign,
    handleRescheduleRelease,
    handleRescheduleTarget,
    handleRetryTarget,
    handleResumeRelease,
    handleAddChannel,
  } = useCalendarReleaseActions({
    campaignId,
    initialSelectedReleaseId: searchParams.get(CALENDAR_POST_PARAM),
    releases,
    setReleases,
    getReleaseGroupsService,
    getPostsService,
    notificationsService,
    openPostRepurposeModal,
    push,
    href,
  });
  const {
    editingCadence,
    setEditingCadence,
    isCadenceFormOpen,
    setIsCadenceFormOpen,
    isSlotPending,
    generateSlotByIdentity,
    handleDateClick,
    handleGenerateSlot,
    handleWriteSlot,
    handleSkipSlot,
    handleCancelSlot,
    handleCloseSlot,
    handleEditCadence,
    handleDeleteCadence,
    handleSubmitCadence,
  } = useCalendarSlotActions({
    brandId,
    defaultCredentialId,
    dateRange,
    cadences,
    setCadences,
    setSlots,
    selectedSlot,
    setSelectedSlot,
    setSelectedReleaseId,
    getPostingCadencesService,
    notificationsService,
    push,
    href,
  });
  const { isBulkPending, bulkAbortRef, confirmBulkGenerate } =
    useCalendarBulkGeneration({
      getPostingCadencesService,
      setSlots,
      setSelectedSlot,
      notificationsService,
      openConfirm,
      translate,
    });
  const calendarItems = useMemo(
    () =>
      buildContentCalendarItems({
        articles,
        newsletters,
        releases,
        slots,
        globalFilterQuery,
        calendarView,
        includeCancelled: filters.status.includes(ReleaseStatus.CANCELLED),
        translate,
      }),
    [
      articles,
      newsletters,
      filters.status,
      globalFilterQuery,
      calendarView,
      releases,
      slots,
      translate,
    ],
  );

  const {
    getEventColor,
    getEventBadge: statusBadge,
    getEventActions,
    getEventAccounts,
    getEventChannels,
    canOpenEvent,
    isItemDraggable,
  } = useCalendarEventPresentation({
    credentials,
    generateSlotByIdentity,
    translate,
  });
  const { credentialOptions, platformOptions, preferredTimes } =
    useCalendarChannelOptions({
      credentials,
      credentialIds: filters.credentialId,
    });
  const {
    setOverflowNode,
    setFiltersNode,
    setRefresh,
    setScheduleActionsNode,
    setViewToggleNode,
  } = usePostsLayout();
  // use-effect-audit: ignore registers the page refresh handler with the shell
  useEffect(() => {
    if (!embedded) return;
    setRefresh(() => reload);
    return () => setRefresh(() => () => {});
  }, [embedded, reload, setRefresh]);

  // The brand's schedule zone when it has one, otherwise the viewer's own zone,
  // so the grid and the side panel (which formats in the viewer's zone) show the
  // same clock time for a post.
  const brandTimezone = selectedBrand?.agentConfig?.schedule?.timezone;
  const timezone = useMemo(
    () => brandTimezone?.trim() || getBrowserTimezone(),
    [brandTimezone],
  );

  const missingIdentityKeys = useMemo(
    () =>
      slots
        .filter((slot) => isMissingCalendarSlot(slot))
        .map((slot) => slot.identityKey),
    [slots],
  );

  const handleEventClick = useCallback(
    (item: ContentCalendarItem) => {
      if (item.itemType === 'day-aggregate') {
        if (item.missingIdentityKeys.length > 0) {
          confirmBulkGenerate(item.missingIdentityKeys);
        }
        return;
      }

      if (item.itemType === 'slot') {
        // One selection owns the context sidebar at a time.
        setSelectedReleaseId(null);
        setSelectedSlot(item.slot);
        return;
      }

      if (item.itemType === 'newsletter') {
        push(href(createArtifactEditorRoute('newsletter', item.newsletter.id)));
        return;
      }
      if (item.itemType === 'article') {
        // Refinement belongs to the artifact — open the article's editor page.
        push(href(createArtifactEditorRoute('article', item.article.id)));
        return;
      }

      setDrawerError(null);
      setSelectedSlot(null);
      setSelectedReleaseId(item.release.id);
    },
    [confirmBulkGenerate, href, push, setSelectedReleaseId, setDrawerError],
  );

  // Articles and newsletters open their editor page: prepare it while the
  // pointer or focus is on the event, before the click.
  const handleEventIntent = useCallback(
    (item: ContentCalendarItem) => {
      if (item.itemType === 'newsletter') {
        getIntentProps(
          href(createArtifactEditorRoute('newsletter', item.newsletter.id)),
        ).onPointerEnter();
      } else if (item.itemType === 'article') {
        getIntentProps(
          href(createArtifactEditorRoute('article', item.article.id)),
        ).onPointerEnter();
      }
    },
    [getIntentProps, href],
  );

  // The calendar's arrow and double-click go straight to the post, the same
  // page the sidebar's "Open post" button opens.
  const handleEventOpen = useCallback(
    (item: ContentCalendarItem) => {
      if (item.itemType !== 'release') {
        return;
      }
      const targetId = releaseTargets(item.release)[0]?.id ?? item.release.id;
      push(href(getPublishingPostHref(targetId)));
    },
    [href, push],
  );

  const getEventBadge = useCallback(
    (item: ContentCalendarItem) => {
      const status = statusBadge(item);
      if (status || item.itemType !== 'release') return status;
      const warning = spacingByRelease.get(item.release.id)?.[0];
      return warning
        ? { label: `${warning.gapMinutes} min gap`, tone: 'warning' as const }
        : null;
    },
    [statusBadge, spacingByRelease],
  );

  const renderEventPreview = useCallback(
    (item: ContentCalendarItem) => {
      return item.itemType === 'release' ? (
        <>
          <CalendarEventPreview release={item.release} />
          {spacingByRelease.get(item.release.id)?.map((warning) => (
            <InlineMessage key={warning.targetId} tone="warning">
              {warning.message}
            </InlineMessage>
          ))}
        </>
      ) : null;
    },
    [spacingByRelease],
  );

  const handleDatesChange = useCallback(
    (start: Date, end: Date) => {
      setDateRange({ end, start });
    },
    [setDateRange],
  );

  // On a phone the Publishing desk's "..." menu takes New cadence, so the
  // title row keeps room for the controls used every visit. The campaign shell
  // owns its own "..." menu, so a campaign calendar keeps the button.
  const isDesktopNavigation = useIsDesktopNavigation();
  const isCadenceInMenu = !campaignId && !isDesktopNavigation;
  const openNewCadence = useCallback(() => {
    setEditingCadence(null);
    setIsCadenceFormOpen(true);
  }, [setEditingCadence, setIsCadenceFormOpen]);

  const cadenceActions = useMemo(
    () => (
      <>
        {isCadenceInMenu ? null : (
          <Button
            aria-label={translate('newCadence')}
            isDisabled={!defaultCredentialId}
            onClick={openNewCadence}
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
          >
            <Repeat className="size-4" />
            Cadence
          </Button>
        )}
        {missingIdentityKeys.length > 0 ? (
          <Button
            aria-label={translate('bulkGenerate', {
              count: missingIdentityKeys.length,
            })}
            isDisabled={isBulkPending}
            onClick={() => confirmBulkGenerate(missingIdentityKeys)}
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
          >
            {translate('bulkGenerate', { count: missingIdentityKeys.length })}
          </Button>
        ) : null}
        {isBulkPending ? (
          <Button
            onClick={() => bulkAbortRef.current?.abort()}
            size={ButtonSize.SM}
            variant={ButtonVariant.GHOST}
          >
            {translate('cancelBulk')}
          </Button>
        ) : null}
      </>
    ),
    [
      bulkAbortRef,
      confirmBulkGenerate,
      defaultCredentialId,
      isBulkPending,
      isCadenceInMenu,
      missingIdentityKeys,
      openNewCadence,
      translate,
    ],
  );

  const filterMenu = useMemo(
    () => (
      <ReleaseCalendarFilters
        credentialOptions={credentialOptions}
        filters={filters}
        onChange={setFilters}
        platformOptions={platformOptions}
      />
    ),
    [credentialOptions, filters, platformOptions],
  );

  // A new article joins no campaign, so only the Publishing desk offers it. The
  // campaign shell owns the "..." menu of its own bar.
  const newArticleAction = useMemo(
    () =>
      campaignId ? null : (
        <SubbarOverflowMenu
          actions={[
            {
              icon: <FileText className="size-4" />,
              id: 'new-article',
              label: translate('newArticle'),
              onSelect: () => openModal(ModalEnum.ARTICLE),
            },
            ...(isCadenceInMenu
              ? [
                  {
                    icon: <Repeat className="size-4" />,
                    id: 'new-cadence',
                    isDisabled: !defaultCredentialId,
                    label: translate('newCadence'),
                    onSelect: openNewCadence,
                  },
                ]
              : []),
          ]}
        />
      ),
    [
      campaignId,
      defaultCredentialId,
      isCadenceInMenu,
      openNewCadence,
      translate,
    ],
  );

  // Every control lives in the host's sub bar (the Publishing desk or the
  // campaign shell), on the title row: the cadence actions, filters, then the
  // view dropdown and its period navigation. Nothing sits above the grid.
  // use-effect-audit: ignore registers the toolbar nodes with the page shell
  useEffect(() => {
    setFiltersNode(filterMenu);
    setScheduleActionsNode(cadenceActions);
    setOverflowNode(newArticleAction);
  }, [
    cadenceActions,
    filterMenu,
    newArticleAction,
    setOverflowNode,
    setFiltersNode,
    setScheduleActionsNode,
  ]);

  // use-effect-audit: ignore clears the layout slots it registered when the page unmounts
  useEffect(() => {
    return () => {
      setViewToggleNode(null);
      setFiltersNode(null);
      setScheduleActionsNode(null);
      setOverflowNode(null);
    };
  }, [
    setOverflowNode,
    setFiltersNode,
    setScheduleActionsNode,
    setViewToggleNode,
  ]);

  const handleToolbarChange = useCallback(
    ({ navigation, viewMenu }: CalendarToolbar) => {
      setViewToggleNode(
        <>
          {viewMenu}
          {navigation}
        </>,
      );
    },
    [setViewToggleNode],
  );

  const modal = (
    <>
      {!embedded ? (
        <LazyModalArticle
          onConfirm={reload}
          onCreated={(ids) => {
            const id = Array.isArray(ids) ? ids[0] : ids;
            if (id) push(href(createArtifactEditorRoute('article', id)));
          }}
        />
      ) : null}
      <CalendarRepublishDialog
        isOpen={pendingDrop !== null}
        onCancel={handleCancelPendingDrop}
        onChooseRepublish={handleRepublishDrop}
        pendingAction={
          pendingDropAction === CALENDAR_REPUBLISH_ACTION
            ? pendingDropAction
            : null
        }
      />
      <ReleaseDetailDrawer
        brandId={brandId}
        error={drawerError}
        onAddChannel={handleAddChannel}
        onChangeCampaign={handleChangeCampaign}
        onClose={() => setSelectedReleaseId(null)}
        onRescheduleRelease={handleRescheduleRelease}
        onRescheduleTarget={handleRescheduleTarget}
        onResumeRelease={handleResumeRelease}
        onRetryTarget={handleRetryTarget}
        pendingAction={pendingAction}
        reconnectHref={settingsModalHref('brand/accounts')}
        release={selectedRelease}
        seriesControls={
          selectedRelease?.recurrence ? (
            <EvergreenSeriesControls groupId={selectedRelease.id} />
          ) : null
        }
      />
      <CalendarSlotPanel
        isPending={isSlotPending}
        onCancel={handleCancelSlot}
        onClose={handleCloseSlot}
        onEditCadence={selectedSlot?.cadenceId ? handleEditCadence : undefined}
        onGenerate={handleGenerateSlot}
        onSkip={handleSkipSlot}
        onWrite={handleWriteSlot}
        slot={selectedSlot}
      />
      <CadenceFormSheet
        brandId={brandId}
        cadence={editingCadence}
        credentialId={defaultCredentialId}
        isOpen={isCadenceFormOpen}
        isPending={isSlotPending}
        onClose={() => {
          setIsCadenceFormOpen(false);
          setEditingCadence(null);
        }}
        onDelete={editingCadence ? handleDeleteCadence : undefined}
        onSubmit={handleSubmitCadence}
      />
    </>
  );

  return (
    <ContentCalendar
      embedded={embedded}
      items={calendarItems}
      onEventClick={handleEventClick}
      onEventOpen={handleEventOpen}
      canOpenEvent={canOpenEvent}
      renderEventPreview={renderEventPreview}
      onEventIntent={handleEventIntent}
      onDateClick={handleDateClick}
      onDatesChange={handleDatesChange}
      onViewChange={setCalendarView}
      getEventColor={getEventColor}
      getEventBadge={getEventBadge}
      preferredTimes={preferredTimes}
      timezone={timezone}
      getEventAccounts={getEventAccounts}
      getEventChannels={getEventChannels}
      getEventActions={getEventActions}
      isItemDraggable={isItemDraggable}
      onEventDrop={handleEventDrop}
      onToolbarChange={handleToolbarChange}
      selectedItemId={
        // Month view shows day aggregates, which hold no single post to ring.
        calendarView === 'month'
          ? null
          : (selectedSlot?.identityKey ?? selectedRelease?.id ?? null)
      }
      modal={modal}
      isLoading={isLoading}
    />
  );
}
