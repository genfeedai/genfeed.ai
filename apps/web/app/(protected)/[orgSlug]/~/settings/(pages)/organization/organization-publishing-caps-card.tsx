import { useBrand } from '@contexts/user/brand-context/brand-context';
import { ButtonSize } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  PUBLISHING_QUOTA_CEILINGS,
  type PublishingQuotaTier,
  resolveEffectivePublishingQuota,
  resolvePublishingQuotaCeiling,
} from '@genfeedai/contracts/constants';
import { useAuthedService } from '@genfeedai/hooks/auth/use-authed-service/use-authed-service';
import { useSettingsHref } from '@genfeedai/hooks/navigation/use-settings-href';
import { NotificationsService } from '@services/core/notifications.service';
import { OrganizationsService } from '@services/organization/organizations.service';
import BuyerOnly from '@ui/billing/buyer-only/BuyerOnly';
import {
  Alert,
  AlertActions,
  AlertDescription,
  AlertTitle,
} from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Slider } from '@ui/primitives/slider';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import { Lock } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { useOptionalModalOrganizationScope } from '@/components/shell/modal-organization-scope.context';
import { useCanManageOrganization } from '@/features/settings/access/use-can-manage-organization';
import MixedBadge from '@/features/settings/modal/MixedBadge';
import { resolveMultiOrgField } from '@/features/settings/modal/multi-org-settings.util';
import type {
  PublishingCapField,
  PublishingCapKey,
  PublishingCapsFormState,
} from '@/features/settings/props/organization-publishing-caps-card.props';
import { useOrganization } from '@/hooks/data/organization/use-organization/use-organization';
import { useSaveQueue } from '@/hooks/utils/use-save-queue/use-save-queue';

const PUBLISHING_CAP_FIELDS: PublishingCapField[] = [
  { id: 'org-quota-twitter', key: 'quotaTwitter', labelKey: 'twitter' },
  { id: 'org-quota-instagram', key: 'quotaInstagram', labelKey: 'instagram' },
  { id: 'org-quota-youtube', key: 'quotaYoutube', labelKey: 'youtube' },
  { id: 'org-quota-tiktok', key: 'quotaTiktok', labelKey: 'tiktok' },
];

/** The slider tops out here where no tier sets a ceiling (self-hosted). */
const UNMETERED_SLIDER_MAX = 100;

export default function OrganizationPublishingCapsCard() {
  const { organizationId } = useBrand();
  const modalScope = useOptionalModalOrganizationScope();
  const formKey = modalScope?.isAllOrganizations ? 'all' : organizationId;
  return <PublishingCapsForm key={formKey} />;
}

function PublishingCapsForm() {
  const translate = useTranslations('pages.settings.publishingCaps');
  const translateSettings = useTranslations('common.settings');
  const canManage = useCanManageOrganization();
  const notifications = NotificationsService.getInstance();
  const settingsHref = useSettingsHref();
  const { settings, updateSettings } = useOrganization();
  const modalScope = useOptionalModalOrganizationScope();
  const isAllOrganizations = Boolean(modalScope?.isAllOrganizations);
  const allSettings = modalScope?.fulfilledSettings ?? [];
  const getOrganizationsService = useAuthedService((token: string) =>
    OrganizationsService.getInstance(token),
  );
  const { enqueueSave, isSaving } = useSaveQueue();
  const [drafts, setDrafts] = useState<Partial<PublishingCapsFormState>>({});
  const pendingCaps = useRef(new Map<PublishingCapKey, { value: number }>());

  // A tier the server could not verify is shown with the credit ceilings.
  const tier: PublishingQuotaTier = isAllOrganizations
    ? allSettings.some((entry) => entry.publishingQuotaTier === 'unmetered')
      ? 'unmetered'
      : allSettings.some((entry) => entry.publishingQuotaTier === 'plan')
        ? 'plan'
        : allSettings.some((entry) => entry.publishingQuotaTier === 'credits')
          ? 'credits'
          : (settings?.publishingQuotaTier ?? 'credits')
    : (settings?.publishingQuotaTier ?? 'credits');
  const isLocked = isAllOrganizations
    ? allSettings.length > 0 &&
      allSettings.every(
        (entry) => (entry.publishingQuotaTier ?? 'credits') === 'trial',
      )
    : tier === 'trial';

  const saveCap = (key: PublishingCapKey, value: number) => {
    if (isAllOrganizations && modalScope) {
      void enqueueSave(async () => {
        const outcome = await modalScope.confirmMultiOrgWrite({
          execute: async (organization) => {
            const service = await getOrganizationsService();
            return service.patchSettings(organization.id, { [key]: value });
          },
        });
        setDrafts((current) => ({ ...current, [key]: undefined }));
        if (outcome.cancelled) {
          return;
        }
      });
      return;
    }

    const pending = pendingCaps.current.get(key);
    if (value === pending?.value) {
      return;
    }

    if (!pending && value === settings?.[key]) {
      setDrafts((current) => ({ ...current, [key]: undefined }));
      return;
    }

    const save = { value };
    pendingCaps.current.set(key, save);
    void enqueueSave(async () => {
      try {
        await updateSettings(key, value);
        if (pendingCaps.current.get(key) === save) {
          setDrafts((current) =>
            current[key] === value ? { ...current, [key]: undefined } : current,
          );
        }
        notifications.success(translate('saved'));
      } catch {
        notifications.error(translate('saveFailed'));
      } finally {
        if (pendingCaps.current.get(key) === save) {
          pendingCaps.current.delete(key);
        }
      }
    });
  };

  const readFieldState = (key: PublishingCapKey) =>
    isAllOrganizations
      ? resolveMultiOrgField(allSettings, (entry) =>
          resolveEffectivePublishingQuota(
            entry.publishingQuotaTier ?? 'credits',
            key,
            entry[key],
          ),
        )
      : null;

  const readValue = (key: PublishingCapKey): number => {
    if (drafts[key] !== undefined) {
      return drafts[key];
    }
    if (isAllOrganizations) {
      const state = readFieldState(key);
      if (state?.kind === 'uniform') {
        return state.value;
      }
      if (state?.kind === 'mixed') {
        return state.values[0];
      }
    }
    return resolveEffectivePublishingQuota(tier, key, settings?.[key]);
  };

  const readMax = (key: PublishingCapKey): number =>
    tier === 'unmetered'
      ? UNMETERED_SLIDER_MAX
      : resolvePublishingQuotaCeiling(tier, key);

  const readHint = (key: PublishingCapKey): string => {
    if (tier === 'trial') {
      return translate('hint.trial');
    }
    if (tier === 'credits') {
      return translate('hint.credits', {
        max: readMax(key),
        planMax: PUBLISHING_QUOTA_CEILINGS.plan[key],
      });
    }
    return tier === 'plan'
      ? translate('hint.plan', { max: readMax(key) })
      : translate('hint.unmetered');
  };

  return (
    <SettingsSection
      description={
        <>
          {translate('helpText')}
          {canManage ? null : (
            <span className="mt-1 block">{translateSettings('adminOnly')}</span>
          )}
        </>
      }
      title={translate('cardLabel')}
    >
      {PUBLISHING_CAP_FIELDS.map((field) => {
        const value = readValue(field.key);
        const isMixed =
          drafts[field.key] === undefined &&
          readFieldState(field.key)?.kind === 'mixed';
        return (
          <SettingsRow
            badge={
              isMixed ? (
                <MixedBadge testId={`mixed-badge-${field.key}`} />
              ) : null
            }
            description={
              <span className="flex items-center gap-1">
                {isLocked ? <Lock aria-hidden className="size-3.5" /> : null}
                {readHint(field.key)}
              </span>
            }
            htmlFor={field.id}
            key={field.key}
            label={translate(`platforms.${field.labelKey}`)}
          >
            <div className="flex w-full items-center gap-4">
              <Slider
                aria-label={translate(`platforms.${field.labelKey}`)}
                disabled={!canManage || isLocked}
                id={field.id}
                max={readMax(field.key)}
                min={tier === 'unmetered' || isLocked ? 0 : 1}
                onValueChange={([next]) =>
                  setDrafts((current) => ({ ...current, [field.key]: next }))
                }
                onValueCommit={([next]) => saveCap(field.key, next)}
                step={1}
                value={[value]}
              />
              <span className="w-20 shrink-0 text-right text-sm tabular-nums">
                {isLocked
                  ? translate('locked')
                  : value === 0
                    ? translate('noCap')
                    : translate('perDay', { count: value })}
              </span>
            </div>
          </SettingsRow>
        );
      })}
      {!isAllOrganizations && tier === 'trial' ? (
        <Alert variant="note">
          <AlertDescription>{translate('notice.trial')}</AlertDescription>
          <AlertActions>
            <BuyerOnly>
              <Button asChild size={ButtonSize.SM}>
                <Link href={APP_ROUTES.ONBOARDING.PLANS}>
                  {translate('notice.choosePlan')}
                </Link>
              </Button>
            </BuyerOnly>
          </AlertActions>
        </Alert>
      ) : null}
      {!isAllOrganizations && tier === 'credits' ? (
        <Alert variant="info">
          <AlertTitle>{translate('notice.creditsTitle')}</AlertTitle>
          <AlertDescription>{translate('notice.creditsBody')}</AlertDescription>
          <AlertActions>
            <BuyerOnly>
              <Button asChild size={ButtonSize.SM}>
                <Link href={settingsHref(APP_ROUTES.SETTINGS.SUBSCRIPTION)}>
                  {translate('notice.choosePlan')}
                </Link>
              </Button>
            </BuyerOnly>
          </AlertActions>
        </Alert>
      ) : null}
      {isSaving ? (
        <InlineMessage size="xs" tone="muted">
          {translate('saving')}
        </InlineMessage>
      ) : null}
    </SettingsSection>
  );
}
