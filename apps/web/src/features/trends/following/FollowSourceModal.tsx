'use client';
import {
  ButtonSize,
  ButtonVariant,
  CardVariant,
  ComponentSize,
  formatPlatformLabel,
  parseSocialPostUrl,
  parseXListId,
  SocialSourcePlatform,
  SocialSourceType,
} from '@genfeedai/contracts';
import type {
  ISocialSource,
  SocialSourceValidationResult,
} from '@genfeedai/contracts/interfaces';
import { formatCompactNumber } from '@helpers/formatting/format/format.helper';
import { getPlatformIcon } from '@helpers/ui/platform-icon/platform-icon.helper';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { SocialSourcesService } from '@services/social/social-sources.service';
import Card from '@ui/card/Card';
import PlatformBadge from '@ui/display/platform-badge/PlatformBadge';
import Loading from '@ui/loading/default/Loading';
import { Avatar } from '@ui/primitives/avatar';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { EmptyState } from '@ui/primitives/empty-state';
import { Form } from '@ui/primitives/form';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import FormSearchbar from '@ui/primitives/searchbar';
import { Download, Plus, Search, UserPlus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  type ChangeEvent,
  type FormEvent,
  useCallback,
  useMemo,
  useState,
} from 'react';
import { getSafeExternalUrl } from '@/features/trends/shared/safe-external-url';

const HTTP_PROTOCOL_PREFIX_PATTERN = /^https?:\/\//i;
const LEADING_AT_SIGN_PATTERN = /^@/;
const LEADING_SLASHES_PATTERN = /^\/+/;
const WHITESPACE_PATTERN = /\s/;

const PLATFORM_OPTIONS = [
  { labelKey: 'platforms.twitter', value: SocialSourcePlatform.TWITTER },
  { labelKey: 'platforms.instagram', value: SocialSourcePlatform.INSTAGRAM },
  { labelKey: 'platforms.tiktok', value: SocialSourcePlatform.TIKTOK },
  { labelKey: 'platforms.youtube', value: SocialSourcePlatform.YOUTUBE },
  { labelKey: 'platforms.linkedin', value: SocialSourcePlatform.LINKEDIN },
  { labelKey: 'platforms.threads', value: SocialSourcePlatform.THREADS },
] as const;

type SourceCandidate = {
  key: string;
  platform: SocialSourcePlatform;
  handle: string;
  displayName?: string | null;
  avatarUrl?: string | null;
  profileUrl?: string | null;
  followersCount?: number | null;
  externalId?: string | null;
  isList: boolean;
  /** A keyword search: `handle` holds the phrase. */
  isSearch: boolean;
  isAlreadyFollowed: boolean;
  isValid: boolean;
  error?: string;
};

type Props = {
  brandId: string;
  existingSources: ISocialSource[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onFollowed: () => Promise<void> | void;
};

export function normalizeSearchQuery(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    return '';
  }
  try {
    if (HTTP_PROTOCOL_PREFIX_PATTERN.test(trimmed)) {
      const url = new URL(trimmed);
      const path = url.pathname.split('/').find(Boolean) ?? '';
      return path.replace(LEADING_AT_SIGN_PATTERN, '').toLowerCase();
    }
  } catch {
    // treat as plain handle
  }
  return trimmed
    .replace(LEADING_AT_SIGN_PATTERN, '')
    .replace(LEADING_SLASHES_PATTERN, '')
    .toLowerCase();
}

export function candidateKey(platform: string, handle: string): string {
  return `${platform}:${handle.toLowerCase()}`;
}

/** Several words can only be a keyword search: no handle holds a space. */
function isKeywordPhrase(input: string): boolean {
  const trimmed = input.trim();
  return (
    WHITESPACE_PATTERN.test(trimmed) &&
    !HTTP_PROTOCOL_PREFIX_PATTERN.test(trimmed)
  );
}

/**
 * Where an input is looked up. Threads is followed by keyword, so it takes a
 * phrase or a bare word, never a link or an @handle.
 */
function canSearchPlatform(
  platform: SocialSourcePlatform,
  input: string,
  isList: boolean,
): boolean {
  if (isList) {
    return platform === SocialSourcePlatform.TWITTER;
  }
  if (platform === SocialSourcePlatform.THREADS) {
    const trimmed = input.trim();
    return (
      !HTTP_PROTOCOL_PREFIX_PATTERN.test(trimmed) &&
      !LEADING_AT_SIGN_PATTERN.test(trimmed)
    );
  }
  return !isKeywordPhrase(input);
}

function isCandidateSelectable(candidate: {
  isAlreadyFollowed: boolean;
  isValid: boolean;
}): boolean {
  return candidate.isValid && !candidate.isAlreadyFollowed;
}

export default function FollowSourceModal({
  brandId,
  existingSources,
  open,
  onOpenChange,
  onFollowed,
}: Props) {
  const translate = useTranslations('common.following.followModal');
  const notifications = useMemo(() => NotificationsService.getInstance(), []);
  const getSocialSourcesService = useAuthedService((token: string) =>
    SocialSourcesService.getInstance(token),
  );

  const [query, setQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [isFollowing, setIsFollowing] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [candidates, setCandidates] = useState<SourceCandidate[]>([]);
  // string[] (not Set) so React state updates stay referentially obvious in tests/UI
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);

  // A pasted URL with a post identifier switches the modal into the explicit
  // import-post vs follow-account choice (#2660) — it never silently degrades
  // into following the whole account.
  const postReference = useMemo(() => parseSocialPostUrl(query), [query]);

  const followedKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const source of existingSources) {
      if (!source.isActive) {
        continue;
      }
      keys.add(candidateKey(String(source.platform), source.handle));
    }
    return keys;
  }, [existingSources]);

  const resetState = useCallback(() => {
    setQuery('');
    setIsSearching(false);
    setIsFollowing(false);
    setIsImporting(false);
    setHasSearched(false);
    setCandidates([]);
    setSelectedKeys([]);
  }, []);

  useResetOnChange([open], () => {
    if (!open) {
      resetState();
    }
  });

  const selectableCandidates = useMemo(
    () => candidates.filter(isCandidateSelectable),
    [candidates],
  );

  const selectedKeySet = useMemo(() => new Set(selectedKeys), [selectedKeys]);

  const selectedCount = useMemo(
    () =>
      selectableCandidates.filter((item) => selectedKeySet.has(item.key))
        .length,
    [selectableCandidates, selectedKeySet],
  );

  const importPost = useCallback(async () => {
    if (!postReference) {
      return;
    }

    try {
      setIsImporting(true);
      const service = await getSocialSourcesService();
      const result = await service.importPost(query.trim(), { brandId });
      notifications.success(
        result.deduplicated
          ? 'Already imported for this brand — metrics refreshed'
          : 'Saved as an Imported source',
      );
      await onFollowed();
      onOpenChange(false);
    } catch (error) {
      logger.error('Failed to import post', {
        error,
        platform: postReference.platform,
        postId: postReference.postId,
      });
      notifications.error((error as Error)?.message || 'Failed to import post');
    } finally {
      setIsImporting(false);
    }
  }, [
    brandId,
    getSocialSourcesService,
    notifications,
    onFollowed,
    onOpenChange,
    postReference,
    query,
  ]);

  const runSearch = useCallback(
    async (queryOverride?: string) => {
      const input = queryOverride ?? query;
      const listId = parseXListId(input);
      const handle = listId ?? normalizeSearchQuery(input);
      if (!handle) {
        notifications.error('Enter a handle to search');
        return;
      }

      try {
        setIsSearching(true);
        setHasSearched(true);
        const service = await getSocialSourcesService();

        const results = await Promise.all(
          PLATFORM_OPTIONS.filter((option) =>
            canSearchPlatform(option.value, input, listId !== null),
          ).map(async (option) => {
            try {
              const result = await service.validateSource(
                option.value,
                listId || option.value === SocialSourcePlatform.THREADS
                  ? input.trim()
                  : handle,
              );
              return { option, result };
            } catch (error: unknown) {
              logger.error('Source search failed', {
                error,
                handle,
                platform: option.value,
              });
              const failed: SocialSourceValidationResult = {
                error: (error as Error)?.message ?? 'Lookup failed',
                valid: false,
              };
              return { option, result: failed };
            }
          }),
        );

        const nextCandidates: SourceCandidate[] = results.map(
          ({ option, result }) => {
            const resolvedHandle = (result.handle || handle)
              .replace(LEADING_AT_SIGN_PATTERN, '')
              .toLowerCase();
            const key = candidateKey(option.value, resolvedHandle);
            return {
              avatarUrl: result.avatarUrl,
              displayName: result.displayName,
              error: result.error,
              externalId: result.externalId,
              followersCount: result.followersCount,
              handle: resolvedHandle,
              isAlreadyFollowed: followedKeys.has(key),
              isList: listId !== null,
              isSearch: option.value === SocialSourcePlatform.THREADS,
              isValid: result.valid,
              key,
              platform: option.value,
              profileUrl: result.profileUrl,
            };
          },
        );

        setCandidates(nextCandidates);
        // Auto-select every new match so a single hit is ready to follow
        // immediately. Any word is a valid keyword search, so one is selected
        // only when the input can be nothing else.
        setSelectedKeys(
          nextCandidates
            .filter(
              (item) =>
                isCandidateSelectable(item) &&
                (!item.isSearch || isKeywordPhrase(input)),
            )
            .map((item) => item.key),
        );
      } catch (error) {
        logger.error('Follow source search failed', error);
        notifications.error('Could not search for that handle');
      } finally {
        setIsSearching(false);
      }
    },
    [followedKeys, getSocialSourcesService, notifications, query],
  );

  const followAuthorInstead = useCallback(() => {
    if (!postReference?.authorHandle) {
      return;
    }
    setQuery(postReference.authorHandle);
    runSearch(postReference.authorHandle).catch(() => undefined);
  }, [postReference, runSearch]);

  const selectAllSelectable = useCallback(() => {
    setSelectedKeys(selectableCandidates.map((item) => item.key));
  }, [selectableCandidates]);

  const clearSelection = useCallback(() => {
    setSelectedKeys([]);
  }, []);

  const followSelected = useCallback(async () => {
    const toFollow = selectableCandidates.filter((item) =>
      selectedKeySet.has(item.key),
    );
    if (!toFollow.length) {
      notifications.error('Select at least one account to follow');
      return;
    }

    try {
      setIsFollowing(true);
      const service = await getSocialSourcesService();
      let followed = 0;
      let failed = 0;

      let postsCollected = 0;

      for (const candidate of toFollow) {
        try {
          const source = await service.post({
            avatarUrl: candidate.avatarUrl ?? undefined,
            displayName: candidate.displayName ?? undefined,
            externalId: candidate.externalId ?? undefined,
            followersCount: candidate.followersCount ?? undefined,
            handle: candidate.handle,
            platform: candidate.platform,
            profileUrl: candidate.profileUrl ?? undefined,
            ...(candidate.isList ? { sourceType: SocialSourceType.LIST } : {}),
            ...(candidate.isSearch
              ? { sourceType: SocialSourceType.SEARCH }
              : {}),
          });
          const syncResult = await service.syncSource(source.id, {
            brandId,
            limit: 25,
          });
          postsCollected += syncResult.count ?? 0;
          followed += 1;
        } catch (error) {
          failed += 1;
          logger.error('Failed to follow candidate source', {
            error,
            handle: candidate.handle,
            platform: candidate.platform,
          });
        }
      }

      if (followed > 0) {
        notifications.success(
          postsCollected > 0
            ? followed === 1
              ? `Followed 1 source · ${postsCollected} posts`
              : `Followed ${followed} sources · ${postsCollected} posts`
            : followed === 1
              ? 'Source followed · 0 posts collected (check collector config)'
              : `${followed} sources followed · 0 posts collected`,
        );
        await onFollowed();
        onOpenChange(false);
      }
      if (failed > 0) {
        notifications.error(
          failed === 1
            ? 'One account could not be followed'
            : `${failed} accounts could not be followed`,
        );
      }
    } catch (error) {
      logger.error('Batch follow failed', error);
      notifications.error('Failed to follow selected accounts');
    } finally {
      setIsFollowing(false);
    }
  }, [
    brandId,
    getSocialSourcesService,
    notifications,
    onFollowed,
    onOpenChange,
    selectableCandidates,
    selectedKeySet,
  ]);

  const handleSubmitSearch = useCallback(
    (event: FormEvent) => {
      event.preventDefault();
      // A pasted post URL requires an explicit import/follow choice — Enter
      // must not create anything on its own.
      if (postReference) {
        return;
      }
      runSearch().catch(() => undefined);
    },
    [postReference, runSearch],
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{translate('title')}</DialogTitle>
          <DialogDescription>{translate('description')}</DialogDescription>
        </DialogHeader>

        <DialogBody className="flex flex-col gap-4">
          <Form onSubmit={handleSubmitSearch}>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <FormSearchbar
                  value={query}
                  onChange={(event: ChangeEvent<HTMLInputElement>) =>
                    setQuery(event.target.value)
                  }
                  onClear={() => {
                    setQuery('');
                    setCandidates([]);
                    setHasSearched(false);
                    setSelectedKeys([]);
                  }}
                  placeholder="Handle or post URL (e.g. x.com/…/status/…)"
                />
              </div>
              {!postReference ? (
                <Button
                  icon={<Search className="size-4" />}
                  isLoading={isSearching}
                  label="Search"
                  type="submit"
                  variant={ButtonVariant.SECONDARY}
                />
              ) : null}
            </div>
          </Form>

          <div className="min-h-40 space-y-3">
            {postReference ? (
              <Card variant={CardVariant.DEFAULT}>
                <div className="flex flex-wrap items-center gap-2 text-sm text-foreground">
                  {getPlatformIcon(postReference.platform, 'h-4 w-4')}
                  <span className="font-medium">
                    {translate('postLabel', {
                      platform:
                        formatPlatformLabel(postReference.platform) ??
                        postReference.platform,
                    })}
                  </span>
                  {postReference.authorHandle ? (
                    <span className="text-foreground/60">
                      {translate('byAuthor', {
                        author: postReference.authorHandle,
                      })}
                    </span>
                  ) : null}
                </div>
                <p className="text-xs leading-5 text-foreground/60">
                  {translate('postChoice')}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    icon={<Download className="size-4" />}
                    isLoading={isImporting}
                    label="Import post"
                    onClick={() => {
                      importPost().catch(() => undefined);
                    }}
                    size={ButtonSize.SM}
                    type="button"
                    variant={ButtonVariant.DEFAULT}
                  />
                  {postReference.authorHandle ? (
                    <Button
                      icon={<UserPlus className="size-4" />}
                      isDisabled={isImporting}
                      label={`Follow @${postReference.authorHandle} instead`}
                      onClick={followAuthorInstead}
                      size={ButtonSize.SM}
                      type="button"
                      variant={ButtonVariant.SECONDARY}
                    />
                  ) : null}
                </div>
              </Card>
            ) : null}

            {isSearching ? (
              <Loading isFullSize={false} message={translate('lookingUp')} />
            ) : null}

            {!isSearching &&
            !postReference &&
            hasSearched &&
            !candidates.length ? (
              <EmptyState title={translate('noAccounts')} />
            ) : null}

            {!isSearching && !postReference && candidates.length > 0 ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-foreground/60">
                    {candidates.some((candidate) => candidate.isList)
                      ? translate('listHint')
                      : candidates.every((candidate) => candidate.isSearch)
                        ? translate('searchHint')
                        : selectableCandidates.length
                          ? `${selectableCandidates.length} account${selectableCandidates.length === 1 ? '' : 's'} available`
                          : 'No new accounts to follow'}
                  </p>
                  {selectableCandidates.length > 0 ? (
                    <div className="flex gap-1">
                      {selectableCandidates.length > 1 ? (
                        <Button
                          label="Select all"
                          onClick={selectAllSelectable}
                          size={ButtonSize.SM}
                          type="button"
                          variant={ButtonVariant.GHOST}
                        />
                      ) : null}
                      <Button
                        label="Clear"
                        onClick={clearSelection}
                        size={ButtonSize.SM}
                        type="button"
                        variant={ButtonVariant.GHOST}
                      />
                    </div>
                  ) : null}
                </div>

                <OptionTileGroup
                  ariaLabel="Source search results"
                  columns={1}
                  onValueChange={setSelectedKeys}
                  type="multiple"
                  value={selectedKeys}
                >
                  {candidates.map((candidate) => {
                    const platformOption = PLATFORM_OPTIONS.find(
                      (option) => option.value === candidate.platform,
                    );
                    const platformLabel = platformOption
                      ? translate(platformOption.labelKey)
                      : candidate.platform;
                    const canSelect = isCandidateSelectable(candidate);
                    const avatarUrl = getSafeExternalUrl(candidate.avatarUrl);
                    const name = candidate.isList
                      ? (candidate.displayName ?? translate('list'))
                      : candidate.isSearch
                        ? `“${candidate.handle}”`
                        : `@${candidate.handle}`;
                    const accountName =
                      candidate.isList || candidate.isSearch
                        ? undefined
                        : candidate.displayName;
                    const lookupError = candidate.isValid
                      ? undefined
                      : candidate.error;

                    return (
                      <OptionTile
                        ariaLabel={
                          canSelect
                            ? `Select ${platformLabel} ${name}`
                            : undefined
                        }
                        description={
                          accountName || lookupError ? (
                            <span className="flex flex-col gap-1">
                              {accountName ? (
                                <span className="flex flex-wrap items-center gap-2">
                                  <span className="min-w-0 truncate">
                                    {accountName}
                                  </span>
                                  {typeof candidate.followersCount ===
                                  'number' ? (
                                    <Badge variant="secondary">
                                      {`${formatCompactNumber(candidate.followersCount)} followers`}
                                    </Badge>
                                  ) : null}
                                </span>
                              ) : null}
                              {lookupError ? <span>{lookupError}</span> : null}
                            </span>
                          ) : undefined
                        }
                        icon={
                          avatarUrl ? (
                            <Avatar
                              alt={
                                candidate.displayName || `@${candidate.handle}`
                              }
                              name={candidate.displayName || candidate.handle}
                              size="lg"
                              src={avatarUrl}
                            />
                          ) : undefined
                        }
                        isUnavailable={!canSelect}
                        key={candidate.key}
                        title={
                          <span className="flex flex-wrap items-center gap-2">
                            <span>{name}</span>
                            <PlatformBadge
                              platform={candidate.platform}
                              size={ComponentSize.SM}
                            />
                            {candidate.isList && candidate.displayName ? (
                              <Badge variant="secondary">
                                {translate('list')}
                              </Badge>
                            ) : null}
                            {candidate.isSearch ? (
                              <Badge variant="secondary">
                                {translate('search')}
                              </Badge>
                            ) : null}
                            {candidate.isAlreadyFollowed ? (
                              <Badge variant="secondary">
                                {translate('following')}
                              </Badge>
                            ) : null}
                            {!candidate.isValid ? (
                              <Badge variant="secondary">
                                {translate('notFound')}
                              </Badge>
                            ) : null}
                          </span>
                        }
                        value={candidate.key}
                      />
                    );
                  })}
                </OptionTileGroup>
              </>
            ) : null}

            {!isSearching && !postReference && !hasSearched ? (
              <EmptyState title={translate('emptyHint')} />
            ) : null}
          </div>
        </DialogBody>

        <DialogFooter>
          <Button
            label="Cancel"
            onClick={() => onOpenChange(false)}
            type="button"
            variant={ButtonVariant.GHOST}
          />
          <Button
            icon={<Plus className="size-4" />}
            isLoading={isFollowing}
            label={
              selectedCount > 1
                ? `Follow ${selectedCount} accounts`
                : 'Follow selected'
            }
            onClick={() => {
              followSelected().catch(() => undefined);
            }}
            type="button"
            variant={ButtonVariant.DEFAULT}
            isDisabled={selectedCount === 0 || isSearching}
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
