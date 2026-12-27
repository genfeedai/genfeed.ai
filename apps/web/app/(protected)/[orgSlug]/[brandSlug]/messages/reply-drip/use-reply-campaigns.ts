import type {
  ConfirmedReplyCampaign,
  IPaginatedResponse,
  ReplyAudienceChoice,
  ReplyAudiencePreview,
} from '@genfeedai/contracts/interfaces';
import type { SocialReplyCampaignModel } from '@genfeedai/models/social/social-reply-campaign.model';
import { getApiErrorMessage } from '@genfeedai/utils/error/error-handler.util';
import { getErrorStatus } from '@genfeedai/utils/error/json-api-status.util';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import {
  isCollectionFetchReady,
  useCollectionScope,
} from '@hooks/navigation/use-collection-scope/use-collection-scope';
import {
  SocialReplyCampaignsService,
  type SocialReplyCampaignTransition,
} from '@services/social/reply-campaigns.service';
import { useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { useCallback, useRef, useState } from 'react';

const REPLY_CAMPAIGNS_KEY = 'reply-campaigns';
type CampaignPage = IPaginatedResponse<SocialReplyCampaignModel>;
const EMPTY_CAMPAIGNS: SocialReplyCampaignModel[] = [];
const getService = (token: string) =>
  SocialReplyCampaignsService.getInstance(token);

export function useReplyCampaigns({
  platform,
  messageType,
}: ReplyAudienceChoice) {
  const scope = useCollectionScope();
  const { brandId, organizationId } = scope;
  const enabled = isCollectionFetchReady(scope);
  const requestedPage = Number(useSearchParams().get('page'));
  const page =
    Number.isSafeInteger(requestedPage) && requestedPage > 0
      ? requestedPage
      : 1;
  const [audienceChanged, setAudienceChanged] = useState(false);
  const pending = useRef(false);
  const [isCreating, setIsCreating] = useState(false);
  const [busyCampaignId, setBusyCampaignId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const getCampaignsService = useAuthedService(getService);
  const queryClient = useQueryClient();

  const campaignsScopeKey = [
    REPLY_CAMPAIGNS_KEY,
    organizationId,
    brandId ?? null,
  ];
  const campaignsQuery = useAuthedQuery<
    SocialReplyCampaignsService,
    CampaignPage
  >({
    enabled,
    queryFn: (service, signal) =>
      service.listPage(
        { brandId, allBrands: scope.pageScope === 'org', page, limit: 50 },
        signal,
      ),
    queryKey: [...campaignsScopeKey, page],
    service: getService,
  });
  const choice = { brandId, platform, messageType };
  const audienceQuery = useAuthedQuery<
    SocialReplyCampaignsService,
    ReplyAudiencePreview
  >({
    enabled,
    queryFn: (service, signal) => service.previewAudience(choice, signal),
    queryKey: ['reply-audience', organizationId, choice],
    service: getService,
  });
  const campaigns = campaignsQuery.data?.items ?? EMPTY_CAMPAIGNS;
  const isLoading = campaignsQuery.isPending || audienceQuery.isPending;
  const loadError =
    (campaignsQuery.data === undefined ? campaignsQuery.error : null) ??
    audienceQuery.error;
  const error =
    actionError ??
    (loadError
      ? getApiErrorMessage(loadError, 'An unexpected error occurred')
      : null);

  const { refetch: refetchCampaigns } = campaignsQuery;
  const { refetch: refetchAudience } = audienceQuery;
  const refresh = useCallback(() => {
    setActionError(null);
    void refetchCampaigns();
    void refetchAudience();
  }, [refetchCampaigns, refetchAudience]);

  async function createCampaign(input: ConfirmedReplyCampaign) {
    if (pending.current) return false;
    pending.current = true;
    setIsCreating(true);
    setAudienceChanged(false);
    setActionError(null);
    try {
      const service = await getCampaignsService();
      await service.createFromAudience(input);
      await queryClient.invalidateQueries({
        queryKey: [REPLY_CAMPAIGNS_KEY, organizationId],
      });
      return true;
    } catch (err) {
      if (getErrorStatus(err) === 409) {
        setAudienceChanged(true);
        await refetchAudience();
      } else
        setActionError(getApiErrorMessage(err, 'An unexpected error occurred'));
      return false;
    } finally {
      pending.current = false;
      setIsCreating(false);
    }
  }

  const transitionCampaign = useCallback(
    async (campaignId: string, transition: SocialReplyCampaignTransition) => {
      setBusyCampaignId(campaignId);
      setActionError(null);

      try {
        const service = await getCampaignsService();
        const campaign = await service.transition(campaignId, transition);
        const filter = { queryKey: [REPLY_CAMPAIGNS_KEY, organizationId] };
        await queryClient.cancelQueries(filter);
        queryClient.setQueriesData<CampaignPage>(
          filter,
          (current) =>
            current && {
              ...current,
              items: current.items.map((item) =>
                item.id === campaign.id ? campaign : item,
              ),
            },
        );
      } catch (err: unknown) {
        setActionError(getApiErrorMessage(err, 'An unexpected error occurred'));
      } finally {
        setBusyCampaignId(null);
      }
    },
    [getCampaignsService, queryClient, organizationId],
  );

  return {
    busyCampaignId,
    campaigns,
    createCampaign,
    audience: enabled && !audienceQuery.error ? audienceQuery.data : undefined,
    audienceChanged,
    choice,
    totals: {
      totalDocs: campaignsQuery.data?.total ?? 0,
      totalPages: campaignsQuery.data?.totalPages ?? 1,
    },
    error,
    isCreating,
    isLoading,
    refresh,
    transitionCampaign,
  };
}
