'use client';
import { CredentialPlatform } from '@genfeedai/contracts';
import { toConnectedAccount } from '@genfeedai/helpers/publisher/connected-account.helper';
import ConnectedAccount from '@ui/display/connected-account/ConnectedAccount';
import { getConnectedAccountText } from '@ui/display/connected-account/connected-account.util';
import { Button } from '@ui/primitives/button';
import { Checkbox } from '@ui/primitives/checkbox';
import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import YouTubeUploadDeclaration from '@ui/publisher/YouTubeUploadDeclaration';
import { useTranslations } from 'next-intl';
import type { TurboScheduleProps } from './turbo-project.types';

export default function TurboSchedule({
  canSchedule,
  targets,
  credentials,
  disabled,
  onChange,
  onSchedule,
}: TurboScheduleProps) {
  const t = useTranslations('pages.turboProjects');
  function change(
    id: string,
    patch: { isSelected?: boolean; scheduledDate?: string },
  ) {
    const credential = credentials.find((entry) => entry.id === id);
    if (!credential) return;
    const existing = targets.find((target) => target.credentialId === id);
    const target = {
      credentialId: id,
      platform: String(credential.platform).toLowerCase(),
      isSelected: false,
      ...existing,
      ...patch,
    };
    onChange([...targets.filter((entry) => entry.credentialId !== id), target]);
  }
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">{t('scheduleHint')}</p>
      {credentials.map((credential) => {
        const target = targets.find(
          (entry) => entry.credentialId === credential.id,
        );
        const account = toConnectedAccount(credential);
        const label = getConnectedAccountText(account).primary;
        const date = target?.scheduledDate
          ? new Date(target.scheduledDate)
          : null;
        const local =
          date && !Number.isNaN(date.getTime())
            ? new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
                .toISOString()
                .slice(0, 16)
            : '';
        return (
          <div
            key={credential.id}
            className="flex flex-wrap items-center gap-3"
          >
            <Label className="flex items-center gap-2 font-normal leading-normal">
              <Checkbox
                checked={target?.isSelected ?? false}
                disabled={disabled}
                onCheckedChange={(checked) =>
                  change(credential.id, { isSelected: checked === true })
                }
              />
              <ConnectedAccount account={account} size="xs" />
            </Label>
            <Input
              aria-label={t('scheduleFor', { name: label })}
              type="datetime-local"
              value={local}
              disabled={disabled}
              onChange={(event) =>
                change(credential.id, {
                  scheduledDate: event.target.value
                    ? new Date(event.target.value).toISOString()
                    : undefined,
                })
              }
            />
          </div>
        );
      })}
      {!credentials.length && <p>{t('noAccounts')}</p>}
      {targets.some(
        (target) =>
          target.isSelected && target.platform === CredentialPlatform.YOUTUBE,
      ) ? (
        <YouTubeUploadDeclaration />
      ) : null}
      <Button
        isDisabled={
          disabled ||
          !canSchedule ||
          !targets.some(
            (target) =>
              target.isSelected &&
              credentials.some(
                (credential) => credential.id === target.credentialId,
              ),
          )
        }
        onClick={onSchedule}
      >
        {t('scheduleApproved')}
      </Button>
    </div>
  );
}
