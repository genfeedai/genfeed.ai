'use client';
import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { learningContractIdSchema } from '@genfeedai/contracts/api-types/contracts/content-learning-generation.contract';
import { APP_ROUTES, withModalParam } from '@genfeedai/contracts/constants';
import type {
  BrandedGenerationReceiptReadV1,
  BrandedGenerationReceiptRevisionReadV1,
} from '@genfeedai/contracts/interfaces/content/branded-generation-receipt-read.interface';
import { useRouteParams } from '@genfeedai/hooks/navigation/use-route-params';
import { useSettingsHref } from '@genfeedai/hooks/navigation/use-settings-href';
import type { BrandedGenerationReceiptInspectorInput } from '@genfeedai/props/content/branded-generation-receipt.props';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { BrandedGenerationReceiptsService } from '@services/ai/branded-generation-receipts.service';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import Container from '@ui/layout/container/Container';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { InlineMessage } from '@ui/primitives/inline-message';
import { MetaLine } from '@ui/typography/meta-line';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import BrandedGenerationReceiptInspector from '@/components/generation-receipts/BrandedGenerationReceiptInspector';
import GenerationReceiptListItem from '@/components/generation-receipts/GenerationReceiptListItem';
import { getGenerationReceiptMediaId } from '@/components/generation-receipts/generation-receipt-summary.util';
import { useBrandDetail } from '@/hooks/pages/use-brand-detail/use-brand-detail';
import { useGenerationReceiptMedia } from '@/hooks/ui/generation-receipts/use-generation-receipt-media';
import { receiptReadUnavailable } from './receipt-read-error.util';

function getReceiptPath(receiptId: string): string {
  return withModalParam(
    APP_ROUTES.SETTINGS.AGENT_RECEIPTS,
    'receiptId',
    receiptId,
  );
}

const NON_NEGATIVE_INTEGER_PATTERN = /^(0|[1-9][0-9]{0,9})$/;

function selection(query: ReturnType<typeof useSearchParams>) {
  const ids = query.getAll('receiptId'),
    revisions = query.getAll('revision');
  const id = ids[0];
  const raw = revisions[0];
  const invalid =
    ids.length > 1 ||
    revisions.length > 1 ||
    (!id && revisions.length > 0) ||
    (id !== undefined && !learningContractIdSchema.safeParse(id).success) ||
    (raw !== undefined &&
      (!NON_NEGATIVE_INTEGER_PATTERN.test(raw) || Number(raw) > 2147483647));
  return {
    receiptId: invalid ? undefined : id,
    revision: raw === undefined ? undefined : Number(raw),
    invalid,
  };
}
function useReceiptList(organizationId: string, brandId: string) {
  const getService = useAuthedService((token) =>
    BrandedGenerationReceiptsService.getInstance(token),
  );
  const identity = useMemo(
    () => ({ organizationId, brandId, getService }),
    [organizationId, brandId, getService],
  );
  const current = useRef(identity);
  current.current = identity;
  const request = useRef<AbortController | null>(null);
  const [state, setState] = useState({
    identity,
    items: [] as BrandedGenerationReceiptReadV1[],
    cursor: null as string | null,
    loading: false,
    error: false,
  });
  const load = useCallback(
    async (cursor?: string) => {
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      setState((old) => ({
        ...old,
        identity,
        loading: true,
        error: false,
        ...(cursor !== undefined && old.identity === identity
          ? {}
          : { items: [], cursor: null }),
      }));
      try {
        const service = await getService();
        if (controller.signal.aborted) return;
        const page = await service.list(
          brandId,
          { limit: 10, ...(cursor !== undefined ? { cursor } : {}) },
          controller.signal,
        );
        if (!controller.signal.aborted && current.current === identity)
          setState((old) => ({
            identity,
            items:
              cursor !== undefined && old.identity === identity
                ? [...old.items, ...page.items]
                : page.items,
            cursor: page.nextCursor,
            loading: false,
            error: false,
          }));
      } catch (error) {
        if (!controller.signal.aborted && current.current === identity)
          setState((old) => ({
            identity,
            ...(cursor !== undefined &&
            old.identity === identity &&
            !receiptReadUnavailable(error)
              ? { items: old.items, cursor: old.cursor }
              : { items: [], cursor: null }),
            loading: false,
            error: true,
          }));
      }
    },
    [identity, getService, brandId],
  );
  useLayoutEffect(() => {
    setState({
      identity,
      items: [],
      cursor: null,
      loading: false,
      error: false,
    });
    if (organizationId && brandId) void load();
    return () => request.current?.abort();
  }, [identity, organizationId, brandId, load]);
  return {
    state:
      state.identity === identity
        ? state
        : { identity, items: [], cursor: null, loading: false, error: false },
    load,
  };
}
function useReceiptHistory({
  organizationId,
  brandId,
  receiptId,
}: Pick<
  BrandedGenerationReceiptInspectorInput,
  'organizationId' | 'brandId' | 'receiptId'
>) {
  const getService = useAuthedService((token) =>
    BrandedGenerationReceiptsService.getInstance(token),
  );
  const identity = useMemo(
    () => ({ organizationId, brandId, receiptId, getService }),
    [organizationId, brandId, receiptId, getService],
  );
  const current = useRef(identity);
  current.current = identity;
  const request = useRef<AbortController | null>(null);
  const [state, setState] = useState({
    identity,
    items: [] as BrandedGenerationReceiptRevisionReadV1[],
    cursor: null as number | null,
    loading: false,
    error: false,
    open: false,
  });
  useLayoutEffect(() => {
    setState({
      identity,
      items: [],
      cursor: null,
      loading: false,
      error: false,
      open: false,
    });
    return () => request.current?.abort();
  }, [identity]);
  const load = async (afterRevision?: number) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setState((old) => ({
      ...old,
      ...(afterRevision !== undefined && old.identity === identity
        ? {}
        : { items: [], cursor: null }),
      identity,
      open: true,
      loading: true,
      error: false,
    }));
    try {
      const service = await getService();
      if (controller.signal.aborted) return;
      const page = await service.history(
        brandId,
        receiptId,
        {
          limit: 10,
          ...(afterRevision === undefined ? {} : { afterRevision }),
        },
        controller.signal,
      );
      if (!controller.signal.aborted && current.current === identity)
        setState((old) => ({
          identity,
          items:
            afterRevision !== undefined && old.identity === identity
              ? [...old.items, ...page.items]
              : page.items,
          cursor: page.nextAfterRevision,
          open: true,
          loading: false,
          error: false,
        }));
    } catch (error) {
      if (!controller.signal.aborted && current.current === identity)
        setState((old) => ({
          identity,
          ...(afterRevision !== undefined &&
          old.identity === identity &&
          !receiptReadUnavailable(error)
            ? { items: old.items, cursor: old.cursor }
            : { items: [], cursor: null }),
          open: true,
          loading: false,
          error: true,
        }));
    }
  };
  const visible = state.identity === identity ? state : null;
  return { visible, load };
}
function ReceiptHistory(
  props: Pick<
    BrandedGenerationReceiptInspectorInput,
    'organizationId' | 'brandId' | 'receiptId'
  > & { href: ReturnType<typeof useSettingsHref> },
) {
  const t = useTranslations('pages.generationReceipts');
  const { receiptId, href } = props;
  const { visible, load } = useReceiptHistory(props);
  return (
    <section className="space-y-3">
      <Button
        size={ButtonSize.SM}
        variant={ButtonVariant.SECONDARY}
        disabled={visible?.loading}
        onClick={() => void load()}
      >
        {t('showHistory')}
      </Button>
      {visible?.open ? (
        <>
          <h2 className="text-base font-semibold">{t('history')}</h2>
          <Link href={href(getReceiptPath(receiptId))}>{t('latest')}</Link>
          {visible.error ? (
            <InlineMessage tone="error">{t('loadFailed')}</InlineMessage>
          ) : null}
          <ul className="space-y-2 text-sm">
            {visible.items.map((item) => (
              <li key={item.id}>
                <Link
                  href={href(
                    withModalParam(
                      getReceiptPath(receiptId),
                      'revision',
                      String(item.revision),
                    ),
                  )}
                >
                  <MetaLine
                    isInline
                    items={[
                      t('revision', { revision: item.revision }),
                      item.state,
                    ]}
                  />
                </Link>
              </li>
            ))}
          </ul>
          {visible.cursor !== null ? (
            <Button
              size={ButtonSize.SM}
              variant={ButtonVariant.SECONDARY}
              disabled={visible.loading}
              onClick={() => void load(visible.cursor ?? undefined)}
            >
              {t('loadMore')}
            </Button>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
export default function GenerationReceiptsContent() {
  const t = useTranslations('pages.generationReceipts');
  const { organizationId } = useBrand();
  const detail = useBrandDetail();
  const href = useSettingsHref();
  const query = useSearchParams();
  const params = useRouteParams();
  const selected = selection(query);
  const slug = params.brandSlug;
  const matched =
    typeof slug === 'string' &&
    detail.brand &&
    (detail.brand.slug === slug || detail.brand.id === slug) &&
    detail.brand.id === detail.brandId &&
    !detail.isLoading &&
    detail.hasBrandId;
  const brandId = matched ? detail.brandId : '';
  const { state, load } = useReceiptList(organizationId, brandId);
  const [detailsVersion, setDetailsVersion] = useState(0);
  const mediaIds = useMemo(
    () =>
      state.items.flatMap((item) => {
        const id = getGenerationReceiptMediaId(item);
        return id ? [id] : [];
      }),
    [state.items],
  );
  const media = useGenerationReceiptMedia(mediaIds);
  return (
    <Container
      fullWidth
      label={t('title')}
      refresh={
        <ButtonRefresh
          onClick={() => {
            void load();
            setDetailsVersion((version) => version + 1);
          }}
          isRefreshing={state.loading}
          isDisabled={state.loading || !brandId}
          label={t('refresh')}
        />
      }
    >
      <div className="space-y-6">
        {detail.isLoading || state.loading ? (
          <InlineMessage tone="muted">{t('loading')}</InlineMessage>
        ) : null}
        {state.error && state.items.length > 0 ? (
          <InlineMessage tone="error">{t('loadFailed')}</InlineMessage>
        ) : state.error ? (
          <div role="alert">
            <EmptyState
              surface="card"
              title={t('loadFailed')}
              action={{ label: t('retry'), onClick: () => void load() }}
            />
          </div>
        ) : null}
        {!detail.isLoading && !matched ? (
          <InlineMessage tone="error">{t('unavailable')}</InlineMessage>
        ) : null}
        {!state.loading && brandId && !state.items.length && !state.error ? (
          <EmptyState
            surface="card"
            title={t('empty')}
            description={t('emptyCoverage')}
          />
        ) : null}
        <ul className="space-y-3 text-sm">
          {state.items.map((item) => {
            const mediaId = getGenerationReceiptMediaId(item);
            return (
              <GenerationReceiptListItem
                key={item.id}
                receipt={item}
                href={href(getReceiptPath(item.id))}
                media={mediaId ? (media.get(mediaId) ?? null) : null}
              />
            );
          })}
        </ul>
        {state.cursor ? (
          <Button
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
            disabled={state.loading}
            onClick={() => void load(state.cursor ?? undefined)}
          >
            {t('loadMore')}
          </Button>
        ) : null}
        {selected.invalid ? (
          <InlineMessage tone="error">{t('invalidSelection')}</InlineMessage>
        ) : selected.receiptId && brandId && organizationId ? (
          <>
            <ReceiptHistory
              organizationId={organizationId}
              brandId={brandId}
              receiptId={selected.receiptId}
              href={href}
            />
            <BrandedGenerationReceiptInspector
              organizationId={organizationId}
              brandId={brandId}
              receiptId={selected.receiptId}
              revision={selected.revision}
              refreshKey={detailsVersion}
              isOpen
            />
          </>
        ) : state.items.length > 0 ? (
          <p className="text-sm text-muted-foreground">{t('select')}</p>
        ) : null}
      </div>
    </Container>
  );
}
