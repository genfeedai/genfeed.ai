import {
  getSystemModelPins,
  SYSTEM_MODEL_PINS_CHECKED_ON,
} from '@genfeedai/contracts/constants';
import { useTranslations } from 'next-intl';
import SystemUseStatusBadge from './SystemUseStatusBadge';

/** Each operation the system pins to a model: where, how and how current. */
export default function ModelSystemUse({
  isRegistered,
  modelKey,
}: {
  isRegistered: boolean;
  modelKey: string;
}) {
  const translate = useTranslations('pages.models.detail');
  const pins = getSystemModelPins(modelKey);

  return (
    <div data-testid="model-system-use">
      <h4 className="mb-2 text-sm font-medium text-foreground/70">
        {translate('systemUse')}
      </h4>
      {!isRegistered ? (
        <p className="mb-3 rounded-md border border-border p-3 text-sm text-foreground">
          {translate('notInCatalog')}
        </p>
      ) : null}
      {pins.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {translate('systemUseNone')}
        </p>
      ) : (
        <div className="space-y-4">
          {pins.map((pin) => (
            <div
              className="space-y-2 border-t border-border pt-3 text-sm first:border-0 first:pt-0"
              key={pin.id}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-foreground">
                  {pin.operation}
                </span>
                <SystemUseStatusBadge status={pin.status} />
              </div>
              <p className="text-foreground">{pin.note}</p>
              <p className="text-muted-foreground">
                {translate('usedBy', { value: pin.usedBy })}
              </p>
              <p className="break-words font-mono text-xs text-foreground">
                {pin.pinnedIn}
              </p>
              <p className="text-xs text-muted-foreground">
                {translate('checkedAgainst', {
                  date: SYSTEM_MODEL_PINS_CHECKED_ON,
                  source: pin.checkedAgainst,
                })}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
