'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  MemberRole,
} from '@genfeedai/contracts';
import { EnvironmentService } from '@services/core/environment.service';
import { logger } from '@services/core/logger.service';
import Card from '@ui/card/Card';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import Spinner from '@ui/primitives/spinner';
import { Switch } from '@ui/primitives/switch';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import { Check } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import { useUserRole } from '@/hooks/auth/use-user-role/use-user-role';
import { useOrganization } from '@/hooks/data/organization/use-organization/use-organization';

const CTA_POINT_KEYS = ['consistent', 'trained', 'managed'] as const;

export default function OrganizationCustomModelsCard() {
  const translate = useTranslations('common.settings.organizationCustomModels');
  const { brands, isReady } = useBrand();
  const { settings, updateSettings } = useOrganization();
  const role = useUserRole();
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Fleet is provisioned per brand by Genfeed, but this page is org-level:
  // the org is connected as soon as any of its brands is.
  const isFleetConnected = brands.some((brand) => brand.isFleetEnabled);
  const canManage = role === MemberRole.OWNER || role === MemberRole.ADMIN;

  const handleNsfwToggle = useCallback(
    async (isEnabled: boolean) => {
      setIsSaving(true);
      setError(null);
      try {
        await updateSettings('isFleetNsfwVisible', isEnabled);
      } catch (failure: unknown) {
        logger.error('Failed to update fleet NSFW visibility', failure);
        setError(translate('saveFailed'));
      } finally {
        setIsSaving(false);
      }
    },
    [translate, updateSettings],
  );

  if (!isReady) {
    return (
      <div className="flex items-center justify-center min-h-form">
        <Spinner className="size-8 text-primary" />
      </div>
    );
  }

  if (!isFleetConnected) {
    return (
      <Card label={translate('cta.title')} gap={CardGap.LG}>
        <ul className="space-y-2">
          {CTA_POINT_KEYS.map((key) => (
            <li
              className="flex items-start gap-2 text-sm text-foreground"
              key={key}
            >
              <Check className="mt-0.5 size-4 shrink-0 text-primary" />
              {translate(`cta.points.${key}`)}
            </li>
          ))}
        </ul>
        <div>
          <Button asChild size={ButtonSize.SM} variant={ButtonVariant.DEFAULT}>
            <Link
              href={EnvironmentService.bookingUrl}
              rel="noopener noreferrer"
              target="_blank"
            >
              {translate('cta.action')}
            </Link>
          </Button>
        </div>
      </Card>
    );
  }

  return (
    <SettingsSection title={translate('title')}>
      <SettingsRow
        description={
          <>
            {translate('nsfw.description')}
            {!canManage ? (
              <span className="mt-1 block">{translate('nsfw.adminOnly')}</span>
            ) : null}
          </>
        }
        label={translate('nsfw.label')}
      >
        <Switch
          aria-label={translate('nsfw.label')}
          isChecked={settings?.isFleetNsfwVisible ?? false}
          isDisabled={!canManage || !settings || isSaving}
          onCheckedChange={(isEnabled) => {
            void handleNsfwToggle(isEnabled);
          }}
        />
      </SettingsRow>
      {error ? <InlineMessage tone="error">{error}</InlineMessage> : null}
    </SettingsSection>
  );
}
