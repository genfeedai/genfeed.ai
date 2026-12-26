'use client';

import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardPadding,
  CardVariant,
} from '@genfeedai/contracts';
import {
  formatClockTime,
  parseClockTime,
} from '@genfeedai/contracts/api-types/contracts/credential-posting-times.contract';
import type { IClockTime } from '@genfeedai/contracts/interfaces';
import { resolveAuthToken } from '@helpers/auth/auth.helper';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { CredentialsService } from '@services/organization/credentials.service';
import Card from '@ui/card/Card';
import { Button } from '@ui/primitives/button';
import { Input } from '@ui/primitives/input';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';

interface CredentialPostingTimesEditorProps {
  credentialId: string;
  initialTimes?: IClockTime[];
  onTimesChange?: (times: IClockTime[]) => void;
}

export default function CredentialPostingTimesEditor({
  credentialId,
  initialTimes = [],
  onTimesChange,
}: CredentialPostingTimesEditorProps) {
  const translate = useTranslations('pages.credentialPostingTimes');
  const { getToken } = useAuthIdentity();
  const [times, setTimes] = useState<IClockTime[]>(initialTimes);
  const [draft, setDraft] = useState('09:00');
  const [isSaving, setIsSaving] = useState(false);

  const persistChange = useCallback(
    async (mutate: (service: CredentialsService) => Promise<IClockTime[]>) => {
      setIsSaving(true);
      try {
        const token = (await resolveAuthToken(getToken)) ?? '';
        const service = CredentialsService.getInstance(token);
        const nextTimes = await mutate(service);
        setTimes(nextTimes);
        onTimesChange?.(nextTimes);
      } catch (error) {
        logger.error('Failed to save posting times', error);
        NotificationsService.getInstance().error(
          'Failed to save posting times',
        );
      } finally {
        setIsSaving(false);
      }
    },
    [getToken, onTimesChange],
  );

  // use-effect-audit: ignore abortable request
  useEffect(() => {
    const controller = new AbortController();

    const loadTimes = async () => {
      try {
        const token = (await resolveAuthToken(getToken)) ?? '';
        if (controller.signal.aborted) {
          return;
        }
        const service = CredentialsService.getInstance(token);
        const nextTimes = await service.listPostingTimes(
          credentialId,
          controller.signal,
        );
        if (!controller.signal.aborted) {
          setTimes(nextTimes);
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          logger.error('Failed to load posting times', error);
        }
      }
    };

    void loadTimes();

    return () => {
      controller.abort();
    };
  }, [credentialId, getToken]);

  return (
    <div className="space-y-4" data-testid="posting-times-editor">
      <div className="space-y-1">
        <p className="text-sm font-medium text-foreground">
          {translate('title')}
        </p>
        <p className="max-w-prose text-xs text-muted-foreground">
          {translate('help')}
        </p>
      </div>
      {times.length > 0 ? (
        <ul className="space-y-1">
          {times.map((time) => {
            const label = formatClockTime(time);
            return (
              <Card
                variant={CardVariant.INSET}
                padding={CardPadding.SM}
                gap={CardGap.SM}
                as="li"
                bodyClassName="flex-row items-center justify-between"
                data-testid="posting-time-row"
                key={label}
              >
                <span className="text-xs font-medium tabular-nums">
                  {label}
                </span>
                <Button
                  aria-label={translate('removeAriaLabel', { label })}
                  isDisabled={isSaving}
                  onClick={() => {
                    void persistChange((service) =>
                      service.removePostingTime(credentialId, time),
                    );
                  }}
                  size={ButtonSize.XS}
                  variant={ButtonVariant.GHOST}
                >
                  {translate('remove')}
                </Button>
              </Card>
            );
          })}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">{translate('empty')}</p>
      )}
      <div className="flex items-center gap-2">
        <Input
          aria-label={translate('newPostingTime')}
          className="w-36"
          isDisabled={isSaving}
          onChange={(event) => setDraft(event.target.value)}
          type="time"
          value={draft}
        />
        <Button
          isDisabled={isSaving || !parseClockTime(draft)}
          onClick={() => {
            const parsed = parseClockTime(draft);
            if (!parsed) {
              return;
            }
            void persistChange((service) =>
              service.addPostingTime(credentialId, parsed),
            );
          }}
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
        >
          {translate('addTime')}
        </Button>
      </div>
    </div>
  );
}
