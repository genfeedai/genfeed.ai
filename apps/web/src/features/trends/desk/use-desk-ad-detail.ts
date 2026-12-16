'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import type {
  AdPack,
  AdsChannel,
  AdsResearchDetail,
  AdsResearchItem,
  AdsResearchPlatform,
  CampaignLaunchPrep,
  ISavedAd,
} from '@genfeedai/contracts/interfaces';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { AdsResearchService } from '@services/ads/ads-research.service';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import { buildSaveAdInput } from '@/features/research/ads/useAdsResearchPageClient';
import { useOptionalDiscoveryRemix } from '@/features/research/remix/DiscoveryRemixProvider';
import { useOptionalResearchWorkSurface } from '@/features/research/work-surface/ResearchWorkSurfaceProvider';
import { toAdsResearchFinding } from '@/features/research/work-surface/research-work-surface.types';
import { useSavedAds } from '@/hooks/data/analytics/use-saved-ads/use-saved-ads';

type SelectedDeskAdRef = {
  channel?: AdsChannel;
  id: string;
  platform?: AdsResearchPlatform;
  savedAdId?: string;
  source: 'public' | 'my_accounts';
  sourceId?: string;
  usagePolicy?: AdsResearchItem['usagePolicy'];
};

function findSavedSnapshot(
  savedAds: ISavedAd[],
  ad: Pick<SelectedDeskAdRef, 'id' | 'platform' | 'savedAdId' | 'sourceId'>,
): ISavedAd | undefined {
  if (ad.savedAdId) {
    const byId = savedAds.find((snapshot) => snapshot.id === ad.savedAdId);
    if (byId) return byId;
  }
  const sourceAdId = ad.sourceId || ad.id;
  return savedAds.find(
    (snapshot) =>
      snapshot.platform === ad.platform && snapshot.sourceAdId === sourceAdId,
  );
}

/**
 * Owns the selected competitor ad detail sidebar, save/unsave state, and
 * remix/ad-pack actions inside Discovery's For you feed, reusing the shared
 * `DetailSidebar` contract without duplicating Ads page logic.
 */
export function useDeskAdDetail() {
  const { brandId, selectedBrand } = useBrand();
  const translateAds = useTranslations('pages.adsResearch');
  const surface = useOptionalResearchWorkSurface();
  const remixSurface = useOptionalDiscoveryRemix();
  const saved = useSavedAds();
  const getAdsResearchService = useAuthedService((token: string) =>
    AdsResearchService.getInstance(token),
  );

  const [selectedAd, setSelectedAd] = useState<SelectedDeskAdRef | null>(null);
  const [busyAction, setBusyAction] = useState<
    'ad_pack' | 'workflow' | 'launch_prep' | null
  >(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [adPackResult, setAdPackResult] = useState<AdPack | null>(null);
  const [launchPrepResult, setLaunchPrepResult] =
    useState<CampaignLaunchPrep | null>(null);
  const [workflowResult, setWorkflowResult] = useState<{
    description?: string;
    workflowId: string;
    workflowName: string;
  } | null>(null);

  const brandLabel = selectedBrand?.label || 'Brand';

  const { data: liveDetail, isLoading: detailLoading } =
    useQuery<AdsResearchDetail | null>({
      enabled: Boolean(selectedAd),
      queryFn: async () => {
        if (!selectedAd) return null;
        const service = await getAdsResearchService();
        return service.getDetail({
          channel: selectedAd.channel,
          id: selectedAd.id,
          platform: selectedAd.platform,
          source: selectedAd.source,
        });
      },
      queryKey: ['ads-research-detail', selectedAd],
    });

  const selectedSnapshot = useMemo(
    () =>
      selectedAd ? findSavedSnapshot(saved.savedAds, selectedAd) : undefined,
    [saved.savedAds, selectedAd],
  );

  const detail = useMemo(() => {
    if (!liveDetail) return null;
    return selectedSnapshot
      ? {
          ...liveDetail,
          savedAdId: selectedSnapshot.id,
          savedAt: selectedSnapshot.createdAt,
          savedNote: selectedSnapshot.note ?? undefined,
        }
      : liveDetail;
  }, [liveDetail, selectedSnapshot]);

  const annotateSavedAd = useCallback(
    (ad: AdsResearchItem): AdsResearchItem => {
      const snapshot = findSavedSnapshot(saved.savedAds, {
        id: ad.id,
        platform: ad.platform,
        savedAdId: ad.savedAdId,
        sourceId: ad.sourceId,
      });
      return snapshot
        ? {
            ...ad,
            savedAdId: snapshot.id,
            savedAt: snapshot.createdAt,
            savedNote: snapshot.note ?? undefined,
          }
        : ad;
    },
    [saved.savedAds],
  );

  const selectAd = useCallback(
    (ad: AdsResearchItem) => {
      setActionError(null);
      setAdPackResult(null);
      setLaunchPrepResult(null);
      setWorkflowResult(null);
      setSelectedAd({
        channel: ad.channel,
        id: ad.source === 'my_accounts' ? ad.sourceId : ad.id,
        platform: ad.platform,
        savedAdId: ad.savedAdId,
        source: ad.source,
        sourceId: ad.sourceId,
        usagePolicy: ad.usagePolicy,
      });
      surface?.selectFinding(toAdsResearchFinding(ad));
    },
    [surface],
  );

  const closeDetail = useCallback(() => {
    setSelectedAd(null);
    setActionError(null);
    setAdPackResult(null);
    setLaunchPrepResult(null);
    setWorkflowResult(null);
    surface?.clearFinding();
  }, [surface]);

  const openRemix = useCallback(() => {
    if (!selectedAd || selectedAd.usagePolicy === 'disclosure_only') return;
    if (!remixSurface) {
      setActionError(translateAds('errors.remixUnavailable'));
      return;
    }
    setActionError(null);
    if (selectedSnapshot) {
      void remixSurface.openRemix({
        kind: 'saved_ad',
        savedAdId: selectedSnapshot.id,
      });
      return;
    }
    if (selectedAd.source === 'public') {
      void remixSurface.openRemix({
        adPerformanceId: selectedAd.id,
        kind: 'public_ad',
      });
    }
  }, [remixSurface, selectedAd, selectedSnapshot, translateAds]);

  const toggleSaved = useCallback(
    async (items: AdsResearchItem[]) => {
      if (items.length === 0) return;
      if (!brandId) {
        setActionError(translateAds('swipeFile.brandRequired'));
        return;
      }
      setActionError(null);
      try {
        const snapshots = items
          .map((item) =>
            findSavedSnapshot(saved.savedAds, {
              id: item.id,
              platform: item.platform,
              savedAdId: item.savedAdId,
              sourceId: item.sourceId,
            }),
          )
          .filter((snapshot): snapshot is ISavedAd => Boolean(snapshot));
        if (snapshots.length === items.length) {
          await saved.unsave(snapshots);
          return;
        }
        const unsavedItems = items.filter(
          (item) =>
            !findSavedSnapshot(saved.savedAds, {
              id: item.id,
              platform: item.platform,
              savedAdId: item.savedAdId,
              sourceId: item.sourceId,
            }),
        );
        if (unsavedItems.length === 0) return;
        await saved.save(
          unsavedItems.map((item) =>
            buildSaveAdInput(item, {
              adAccountId: '',
              brandId,
              credentialId: '',
              loginCustomerId: '',
            }),
          ),
        );
      } catch (error) {
        setActionError(
          error instanceof Error
            ? error.message
            : translateAds('swipeFile.updateFailed'),
        );
      }
    },
    [brandId, saved, translateAds],
  );

  const updateSavedNote = useCallback(
    async (id: string, note: string) => {
      if (!brandId) return;
      setActionError(null);
      try {
        await saved.updateNotes([{ brandId, id, note }]);
      } catch (error) {
        setActionError(
          error instanceof Error
            ? error.message
            : translateAds('swipeFile.updateFailed'),
        );
      }
    },
    [brandId, saved, translateAds],
  );

  const runAction = useCallback(
    async (action: 'ad_pack' | 'workflow' | 'launch_prep') => {
      if (!selectedAd || selectedAd.usagePolicy === 'disclosure_only') return;
      setBusyAction(action);
      setActionError(null);
      try {
        const service = await getAdsResearchService();
        const payload = {
          adId: selectedAd.id,
          brandId: brandId || undefined,
          brandName: brandLabel,
          channel: selectedAd.channel,
          objective: 'Conversions',
          platform: selectedAd.platform,
          source: selectedAd.source,
        } as const;

        if (action === 'ad_pack') {
          const result = await service.generateAdPack(payload);
          setAdPackResult(result);
          setLaunchPrepResult(null);
          setWorkflowResult(null);
          return;
        }
        if (action === 'workflow') {
          const result = await service.createRemixWorkflow(payload);
          setAdPackResult(result.adPack);
          setLaunchPrepResult(null);
          setWorkflowResult({
            description: result.workflowDescription,
            workflowId: result.workflowId,
            workflowName: result.workflowName,
          });
          return;
        }
        throw new Error(
          'Choose a connected credential and ad account before preparing a campaign for review.',
        );
      } catch (error) {
        setActionError(
          error instanceof Error ? error.message : 'Action failed. Try again.',
        );
      } finally {
        setBusyAction(null);
      }
    },
    [brandId, brandLabel, getAdsResearchService, selectedAd],
  );

  const selectedKey = selectedAd
    ? `${selectedAd.source}:${selectedAd.platform}:${selectedAd.id}`
    : '';

  return {
    actionError,
    adPackResult,
    annotateSavedAd,
    brandLabel,
    busyAction,
    closeDetail,
    detail,
    detailLoading,
    launchPrepResult,
    openRemix,
    runAction,
    savedMutating: saved.isMutating,
    selectAd,
    selectedAd,
    selectedAdOrigin: surface?.authorizedFindingOrigin ?? 'automatic',
    selectedKey,
    toggleSaved,
    updateSavedNote,
    workflowResult,
  };
}
