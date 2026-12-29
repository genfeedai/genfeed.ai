'use client';

import { ButtonSize, ButtonVariant, CardEmptySize } from '@genfeedai/contracts';
import type {
  ElevenLabsAccountVoice,
  ElevenLabsAccountVoicePage,
} from '@genfeedai/contracts/interfaces';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { VoicesService } from '@services/ingredients/voices.service';
import { useQueryClient } from '@tanstack/react-query';
import InsetSurface from '@ui/display/inset-surface/InsetSurface';
import MediaPlayer from '@ui/media-player/MediaPlayer';
import { Alert, AlertActions, AlertTitle } from '@ui/primitives/alert';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { EmptyState } from '@ui/primitives/empty-state';
import { Input } from '@ui/primitives/input';
import Spinner from '@ui/primitives/spinner';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ElevenLabsAccountVoicesDialogProps } from '@/features/library/props/elevenlabs-account-voices-dialog.props';
import { useDebounce } from '@/hooks/utils/use-debounce/use-debounce';

const SEARCH_DEBOUNCE_MS = 350;
const EMPTY_VOICES: ElevenLabsAccountVoice[] = [];
const ACCOUNT_VOICES_KEY = ['elevenlabs-account-voices'] as const;

/** One search of the connected account: its first page plus every later page loaded. */
function accountVoicesQueryKey(search: string) {
  return [...ACCOUNT_VOICES_KEY, search] as const;
}

function appendUniqueVoices(
  current: ElevenLabsAccountVoice[],
  next: ElevenLabsAccountVoice[],
): ElevenLabsAccountVoice[] {
  const seen = new Set(current.map((voice) => voice.externalVoiceId));
  return [
    ...current,
    ...next.filter((voice) => !seen.has(voice.externalVoiceId)),
  ];
}

/**
 * Browses the organization's connected ElevenLabs account and saves voices
 * as Library references. Importing never changes the remote voice.
 */
export default function ElevenLabsAccountVoicesDialog({
  connectHref,
  onClose,
  onImported,
}: ElevenLabsAccountVoicesDialogProps) {
  const translate = useTranslations('pages.library.accountVoices');
  const notifications = NotificationsService.getInstance();
  const getVoicesService = useAuthedService((token: string) =>
    VoicesService.getInstance(token),
  );

  const [query, setQuery] = useState('');
  const search = useDebounce(query.trim(), SEARCH_DEBOUNCE_MS);
  const queryClient = useQueryClient();
  // Each search is its own cache entry, so reopening the dialog paints the
  // voices already loaded, and a failed search never shows another search's
  // results or cursor.
  const voicesQuery = useAuthedQuery<VoicesService, ElevenLabsAccountVoicePage>(
    {
      queryFn: async (service, signal) => {
        try {
          return await service.findAccountVoices(
            { search: search || undefined },
            signal,
          );
        } catch (error) {
          if (!signal.aborted) {
            logger.error('Failed to load ElevenLabs account voices', error);
          }
          throw error;
        }
      },
      queryKey: accountVoicesQueryKey(search),
      service: (token: string) => VoicesService.getInstance(token),
    },
  );
  const { data: accountVoices, refetch: refetchVoices } = voicesQuery;
  const status = accountVoices?.connection.status ?? null;
  const voices = accountVoices?.voices ?? EMPTY_VOICES;
  const nextPageToken = accountVoices?.hasMore
    ? accountVoices.nextPageToken
    : null;
  // A retry after a failed read has nothing to show yet, so it loads too.
  const isLoading =
    voicesQuery.isPending ||
    (accountVoices === undefined && voicesQuery.isFetching);
  const hasError = voicesQuery.isError;
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [importingId, setImportingId] = useState<string | null>(null);
  // A later page belongs to the search that requested it; a new search
  // cancels it so stale voices and cursors never land in the new list.
  const loadMoreControllerRef = useRef<AbortController | null>(null);

  // A new search cancels the later page of the one before it.
  // use-effect-audit: ignore aborts an in-flight request when the search changes or the dialog unmounts
  useEffect(() => {
    void search;
    return () => loadMoreControllerRef.current?.abort();
  }, [search]);

  const loadMore = useCallback(async () => {
    if (!nextPageToken) return;
    loadMoreControllerRef.current?.abort();
    const controller = new AbortController();
    loadMoreControllerRef.current = controller;
    setIsLoadingMore(true);
    try {
      const service = await getVoicesService();
      const page = await service.findAccountVoices(
        {
          pageToken: nextPageToken,
          search: search || undefined,
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      queryClient.setQueriesData<ElevenLabsAccountVoicePage>(
        { queryKey: accountVoicesQueryKey(search) },
        (current) =>
          current
            ? {
                ...current,
                hasMore: page.hasMore,
                nextPageToken: page.nextPageToken,
                voices: appendUniqueVoices(current.voices, page.voices),
              }
            : current,
      );
    } catch (error) {
      if (controller.signal.aborted) return;
      logger.error('Failed to load more ElevenLabs voices', error);
      notifications.error(translate('loadError'));
    } finally {
      if (loadMoreControllerRef.current === controller) {
        loadMoreControllerRef.current = null;
        setIsLoadingMore(false);
      }
    }
  }, [
    getVoicesService,
    nextPageToken,
    notifications,
    queryClient,
    search,
    translate,
  ]);

  const importVoice = useCallback(
    async (voice: ElevenLabsAccountVoice) => {
      setImportingId(voice.externalVoiceId);
      try {
        const service = await getVoicesService();
        const saved = await service.importAccountVoice(voice.externalVoiceId);
        // Every cached search shows the voice as saved.
        queryClient.setQueriesData<ElevenLabsAccountVoicePage>(
          { queryKey: ACCOUNT_VOICES_KEY },
          (current) =>
            current
              ? {
                  ...current,
                  voices: current.voices.map((item) =>
                    item.externalVoiceId === voice.externalVoiceId
                      ? { ...item, savedVoiceId: String(saved.id) }
                      : item,
                  ),
                }
              : current,
        );
        notifications.success(translate('importSuccess', { name: voice.name }));
        onImported(saved);
      } catch (error) {
        logger.error('Failed to import ElevenLabs voice', error);
        notifications.error(
          getJsonApiErrorMessage(error, translate('importError')),
        );
      } finally {
        setImportingId(null);
      }
    },
    [getVoicesService, notifications, onImported, queryClient, translate],
  );

  const isConnected = status === 'connected';

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{translate('title')}</DialogTitle>
          <DialogDescription>{translate('description')}</DialogDescription>
        </DialogHeader>

        <DialogBody className="flex flex-col gap-4">
          {status === 'disconnected' || status === 'invalid' ? (
            <EmptyState
              actions={
                <Button
                  asChild
                  variant={ButtonVariant.SECONDARY}
                  withWrapper={false}
                >
                  <Link href={connectHref}>
                    {translate('openIntegrations')}
                  </Link>
                </Button>
              }
              description={translate(`${status}.body`)}
              title={translate(`${status}.title`)}
            />
          ) : (
            <div className="flex flex-col gap-3">
              <Input
                aria-label={translate('searchLabel')}
                placeholder={translate('searchLabel')}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />

              {isLoading ? (
                <Spinner
                  ariaLabel={translate('loading')}
                  className="self-center"
                />
              ) : null}

              {hasError && !isLoading ? (
                <Alert variant="destructive">
                  <AlertTitle>{translate('loadError')}</AlertTitle>
                  <AlertActions>
                    <Button
                      label={translate('retry')}
                      variant={ButtonVariant.SECONDARY}
                      onClick={() => {
                        void refetchVoices();
                      }}
                    />
                  </AlertActions>
                </Alert>
              ) : null}

              {isConnected && !isLoading && !hasError && voices.length === 0 ? (
                <EmptyState
                  description={translate('empty')}
                  size={CardEmptySize.SM}
                />
              ) : null}

              {isConnected && !isLoading && voices.length > 0 ? (
                <ul aria-label={translate('listLabel')} className="space-y-2">
                  {voices.map((voice) => {
                    const isSaved = voice.savedVoiceId !== null;
                    const isAvailable = voice.availability === 'available';

                    return (
                      <li key={voice.externalVoiceId}>
                        <InsetSurface
                          className="flex flex-col gap-2"
                          density="compact"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0 space-y-1">
                              <p className="truncate font-medium">
                                {voice.name}
                              </p>
                              <div className="flex flex-wrap gap-1">
                                {voice.category ? (
                                  <Badge variant="secondary">
                                    {voice.category}
                                  </Badge>
                                ) : null}
                                {isAvailable ? null : (
                                  <Badge variant="warning">
                                    {translate(
                                      `availability.${voice.availability}`,
                                    )}
                                  </Badge>
                                )}
                              </div>
                            </div>
                            <Button
                              ariaLabel={translate('importVoice', {
                                name: voice.name,
                              })}
                              isDisabled={!isAvailable || isSaved}
                              isLoading={importingId === voice.externalVoiceId}
                              label={translate(isSaved ? 'imported' : 'import')}
                              onClick={() => {
                                void importVoice(voice);
                              }}
                              size={ButtonSize.SM}
                              variant={
                                isSaved
                                  ? ButtonVariant.GHOST
                                  : ButtonVariant.SECONDARY
                              }
                            />
                          </div>
                          {voice.restriction ? (
                            <Alert role="note" size="sm" variant="warning">
                              {voice.restriction}
                            </Alert>
                          ) : null}
                          {voice.preview ? (
                            <MediaPlayer
                              src={voice.preview}
                              label={voice.name}
                              stopOnUnmount
                            />
                          ) : null}
                        </InsetSurface>
                      </li>
                    );
                  })}
                </ul>
              ) : null}

              {isConnected && nextPageToken && !isLoading ? (
                <Button
                  isLoading={isLoadingMore}
                  label={translate('loadMore')}
                  onClick={() => {
                    void loadMore();
                  }}
                  variant={ButtonVariant.GHOST}
                />
              ) : null}
            </div>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
