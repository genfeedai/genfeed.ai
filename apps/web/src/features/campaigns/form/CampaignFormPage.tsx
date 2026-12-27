'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { useRegisterBreadcrumbLeaf } from '@genfeedai/contexts/ui/breadcrumb-leaf-context';
import { ButtonVariant } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  createPublishingCampaignRoute,
} from '@genfeedai/contracts/constants';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import {
  isBrandResourceReady,
  useCollectionScope,
} from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useDraft } from '@hooks/utils/use-draft/use-draft';
import { CampaignsService } from '@services/content/campaigns.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { useQueryClient } from '@tanstack/react-query';
import Container from '@ui/layout/container/Container';
import Loading from '@ui/loading/default/Loading';
import { Button } from '@ui/primitives/button';
import { Form } from '@ui/primitives/form';
import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { Textarea } from '@ui/primitives/textarea';
import { Flag } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { toDateInputValue } from '@/features/campaigns/campaigns-status';
import CampaignUnavailableState from '@/features/campaigns/detail/CampaignUnavailableState';
import CampaignCreativeContextFields from '@/features/campaigns/form/CampaignCreativeContextFields';
import { useCampaign } from '@/features/campaigns/hooks/use-campaign';
import type { CampaignFormPageProps } from '@/features/campaigns/props/campaign.props';

interface CampaignFormState {
  assetIds: string[];
  audience: string;
  tone: string;
  creativeDirection: string;
  brandId: string;
  brief: string;
  endDate: string;
  name: string;
  objective: string;
  startDate: string;
}

function emptyForm(brandId: string): CampaignFormState {
  return {
    assetIds: [],
    audience: '',
    tone: '',
    creativeDirection: '',
    brandId,
    brief: '',
    endDate: '',
    name: '',
    objective: '',
    startDate: '',
  };
}

function toCampaignForm(
  campaign: NonNullable<ReturnType<typeof useCampaign>['campaign']>,
): CampaignFormState {
  return {
    assetIds: campaign.assetIds ?? [],
    audience: campaign.audience ?? '',
    tone: campaign.tone ?? '',
    creativeDirection: campaign.creativeDirection ?? '',
    brandId: campaign.brandId,
    brief: campaign.brief ?? '',
    endDate: toDateInputValue(campaign.endDate),
    name: campaign.name,
    objective: campaign.objective ?? '',
    startDate: toDateInputValue(campaign.startDate),
  };
}

export default function CampaignFormPage({
  campaignId,
}: CampaignFormPageProps) {
  const translate = useTranslations('pages.publishing.campaigns');
  const collectionScope = useCollectionScope();
  const { brands } = useBrand();
  const { href } = useOrgUrl();
  const router = useRouter();
  const queryClient = useQueryClient();
  const notificationsService = useMemo(
    () => NotificationsService.getInstance(),
    [],
  );
  const getService = useAuthedService((token: string) =>
    CampaignsService.getInstance(token),
  );
  const isEdit = Boolean(campaignId);
  const { campaign, isLoading, isUnavailable } = useCampaign(campaignId);
  useRegisterBreadcrumbLeaf(campaignId ?? '', campaign?.name);
  const defaultBrandId = collectionScope.brandId ?? '';
  // Loads the saved campaign once; later reads never rewrite the form.
  const [form, setForm] = useDraft<CampaignFormState>(
    campaign ? toCampaignForm(campaign) : emptyForm(defaultBrandId),
    campaign?.id ?? null,
  );
  const [isSaving, setIsSaving] = useState(false);
  const [createRequestKey, setCreateRequestKey] = useState(() =>
    crypto.randomUUID(),
  );
  const canPickBrand = collectionScope.pageScope === 'org' && !isEdit;

  if (isEdit && isUnavailable) {
    return <CampaignUnavailableState />;
  }

  if (isEdit && (isLoading || !campaign)) {
    return (
      <Container label={translate('editTitle')} titleVisibility="sr-only">
        <Loading />
      </Container>
    );
  }

  async function handleSubmit(): Promise<void> {
    if (!form.name.trim()) {
      notificationsService.error(translate('nameRequired'));
      return;
    }
    if (!form.brandId) {
      notificationsService.error(translate('brandRequired'));
      return;
    }
    if (
      !isEdit &&
      !isBrandResourceReady({ ...collectionScope, brandId: form.brandId })
    ) {
      notificationsService.error(translate('brandRequired'));
      return;
    }

    setIsSaving(true);
    try {
      const service = await getService();
      const payload = {
        assetIds: form.assetIds,
        audience: form.audience.trim() || null,
        tone: form.tone.trim() || null,
        creativeDirection: form.creativeDirection.trim() || null,
        brandId: form.brandId,
        brief: form.brief.trim() || null,
        endDate: form.endDate || null,
        name: form.name.trim(),
        objective: form.objective.trim() || null,
        startDate: form.startDate || null,
        ...(isEdit ? {} : { idempotencyKey: createRequestKey }),
      };
      const saved =
        isEdit && campaignId
          ? await service.update(campaignId, payload)
          : await service.create(payload);
      await queryClient.invalidateQueries({ queryKey: ['publish-campaigns'] });
      await queryClient.invalidateQueries({
        queryKey: ['publish-campaign', saved.id],
      });
      notificationsService.success(
        isEdit ? translate('updated') : translate('created'),
      );
      router.push(href(createPublishingCampaignRoute(saved.id)));
    } catch (error) {
      logger.error('Failed to save campaign', error);
      notificationsService.error(translate('saveFailed'));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <Container
      icon={Flag}
      label={isEdit ? translate('editTitle') : translate('newCampaign')}
      titleVisibility="sr-only"
    >
      <Form
        className="mx-auto max-w-xl py-6"
        onSubmit={(event) => {
          event.preventDefault();
          void handleSubmit();
        }}
      >
        {canPickBrand ? (
          <div className="flex flex-col gap-2">
            <Label htmlFor="campaign-brand">{translate('columns.brand')}</Label>
            <Select
              onValueChange={(brandId) => {
                setCreateRequestKey(crypto.randomUUID());
                setForm((current) => ({ ...current, brandId, assetIds: [] }));
              }}
              value={form.brandId}
            >
              <SelectTrigger id="campaign-brand">
                <SelectValue placeholder={translate('selectBrand')} />
              </SelectTrigger>
              <SelectContent>
                {brands.map((brand) => (
                  <SelectItem
                    className="normal-case"
                    key={brand.id}
                    value={brand.id}
                  >
                    {brand.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}

        <div className="flex flex-col gap-2">
          <Label htmlFor="campaign-name">{translate('columns.name')}</Label>
          <Input
            id="campaign-name"
            onChange={(event) =>
              setForm((current) => ({ ...current, name: event.target.value }))
            }
            value={form.name}
          />
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="campaign-objective">
            {translate('columns.objective')}
          </Label>
          <Input
            id="campaign-objective"
            onChange={(event) =>
              setForm((current) => ({
                ...current,
                objective: event.target.value,
              }))
            }
            value={form.objective}
          />
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="campaign-brief">{translate('brief')}</Label>
          <Textarea
            id="campaign-brief"
            onChange={(event) =>
              setForm((current) => ({ ...current, brief: event.target.value }))
            }
            rows={5}
            value={form.brief}
          />
        </div>

        <CampaignCreativeContextFields
          brandId={form.brandId}
          value={form}
          onChange={(patch) =>
            setForm((current) => ({
              ...current,
              ...patch,
              audience:
                patch.audience === undefined
                  ? current.audience
                  : (patch.audience ?? ''),
              tone:
                patch.tone === undefined ? current.tone : (patch.tone ?? ''),
              creativeDirection:
                patch.creativeDirection === undefined
                  ? current.creativeDirection
                  : (patch.creativeDirection ?? ''),
            }))
          }
        />

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-2">
            <Label htmlFor="campaign-start">{translate('startDate')}</Label>
            <Input
              id="campaign-start"
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  startDate: event.target.value,
                }))
              }
              type="date"
              value={form.startDate}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="campaign-end">{translate('endDate')}</Label>
            <Input
              id="campaign-end"
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  endDate: event.target.value,
                }))
              }
              type="date"
              value={form.endDate}
            />
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            isDisabled={isSaving}
            label={isEdit ? translate('saveChanges') : translate('create')}
            type="submit"
            variant={ButtonVariant.DEFAULT}
          />
          <Button asChild variant={ButtonVariant.GHOST}>
            <Link href={href(APP_ROUTES.PUBLISHING.CAMPAIGNS)}>
              {translate('cancel')}
            </Link>
          </Button>
        </div>
      </Form>
    </Container>
  );
}
