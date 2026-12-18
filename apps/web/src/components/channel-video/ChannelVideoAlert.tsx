'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { MediaReadinessDiagnostic } from '@genfeedai/contracts/api-types/contracts';
import type { ChannelVideoAlertProps } from '@genfeedai/props/publisher/channel-video.props';
import {
  Alert,
  AlertActions,
  AlertDescription,
  AlertTitle,
} from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { Checkbox } from '@ui/primitives/checkbox';
import { useTranslations } from 'next-intl';
import {
  useChannelVideoActions,
  useChannelVideoStatus,
} from './use-channel-video';

/** The evaluator writes a range limit as "maximum 25Mbps"; a list has no bound. */
const BOUNDED_LIMIT = /^(maximum|minimum) (.+)$/;
const NUMBER_WITH_UNIT = /(\d)([A-Za-z])/g;

/** "43.7Mbps" reads as "43.7 Mbps". */
const spaceUnit = (value: string) => value.replace(NUMBER_WITH_UNIT, '$1 $2');

/**
 * What one channel makes of one video: the limits it breaks with a way to
 * convert, or the copy that is being made or used instead.
 */
export default function ChannelVideoAlert({
  assetId,
  channelLabel: channel,
  credentialId,
  isReadOnly = false,
  videoLabel,
}: ChannelVideoAlertProps) {
  const translate = useTranslations('ui.channelVideo');
  const { data } = useChannelVideoStatus(credentialId, assetId);
  const { convert, isConverting, isSavingSetting, saveSetting } =
    useChannelVideoActions(credentialId);

  if (!data) return null;

  const { conversion, diagnostics } = data;
  const isAttached = conversion?.copyId === assetId;
  if (!isAttached && (isReadOnly || diagnostics.length === 0)) return null;

  const describe = (diagnostic: MediaReadinessDiagnostic) => {
    const { actual, limit, message, property } = diagnostic;
    // These three say the file could not be checked; there is no limit to name.
    if (
      property === 'asset' ||
      property === 'measurement' ||
      property === 'probe'
    ) {
      return message;
    }
    const name = translate(`properties.${property}`);
    const bounded = BOUNDED_LIMIT.exec(limit);
    if (!bounded) {
      return translate('unsupported', {
        actual,
        channel,
        limit,
        property: name,
      });
    }
    return translate(bounded[1] === 'maximum' ? 'over' : 'under', {
      actual: spaceUnit(actual),
      channel,
      limit: spaceUnit(bounded[2]),
      property: name,
    });
  };

  const convertButton = (label: string) => (
    <Button
      isLoading={isConverting}
      label={label}
      onClick={() => void convert(assetId)}
      size={ButtonSize.SM}
      type="button"
      variant={ButtonVariant.SECONDARY}
    />
  );
  const alwaysCheckbox = (
    <div className="mt-2 text-foreground">
      <Checkbox
        className="border-muted-foreground bg-background"
        isChecked={data.isAutoConvertEnabled}
        isDisabled={isSavingSetting}
        label={translate('always', { channel })}
        name={`always-convert-${credentialId}-${assetId}`}
        onChange={(event) => void saveSetting(event.target.checked)}
      />
    </div>
  );

  if (conversion?.state === 'processing') {
    return (
      <Alert size="sm" variant="info">
        <AlertTitle>{translate('processingTitle', { channel })}</AlertTitle>
        <AlertDescription>{translate('processing')}</AlertDescription>
        {isReadOnly ? null : alwaysCheckbox}
      </Alert>
    );
  }

  if (conversion?.state === 'ready') {
    return (
      <Alert size="sm" variant="success">
        <AlertTitle>
          {translate(isAttached ? 'attachedTitle' : 'readyTitle', { channel })}
        </AlertTitle>
        <AlertDescription>
          {translate(isAttached ? 'attached' : 'ready', { channel })}
        </AlertDescription>
        {isReadOnly ? null : alwaysCheckbox}
      </Alert>
    );
  }

  if (conversion?.state === 'failed') {
    return (
      <Alert size="sm" variant="destructive">
        <AlertTitle>{translate('failedTitle', { channel })}</AlertTitle>
        <AlertDescription>
          {conversion.reason ? <p>{conversion.reason}</p> : null}
          <p>{translate(isAttached ? 'failedAttached' : 'failed')}</p>
        </AlertDescription>
        {isReadOnly || !data.isConvertible ? null : (
          <AlertActions>
            {convertButton(translate('convertAgain'))}
          </AlertActions>
        )}
      </Alert>
    );
  }

  const canConvert = data.isAvailable && data.isConvertible;
  const note = canConvert
    ? data.isAutoConvertEnabled
      ? 'autoNote'
      : 'copyNote'
    : data.isAvailable
      ? 'notConvertible'
      : 'unavailable';

  return (
    <Alert size="sm" variant="warning">
      <AlertTitle>
        {videoLabel
          ? translate('titleNamed', { channel, video: videoLabel })
          : translate('title', { channel })}
      </AlertTitle>
      <AlertDescription>
        {diagnostics.map((diagnostic) => (
          <p key={`${diagnostic.code}:${diagnostic.property}`}>
            {describe(diagnostic)}
          </p>
        ))}
        <p>{translate(note)}</p>
      </AlertDescription>
      {canConvert ? (
        <>
          {alwaysCheckbox}
          <AlertActions>
            {convertButton(translate('convert', { channel }))}
          </AlertActions>
        </>
      ) : null}
    </Alert>
  );
}
