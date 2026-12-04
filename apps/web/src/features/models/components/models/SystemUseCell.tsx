import {
  getSystemModelPins,
  getSystemModelStatus,
} from '@genfeedai/contracts/constants';
import { useTranslations } from 'next-intl';
import SystemUseStatusBadge from './SystemUseStatusBadge';

/** The most urgent status of a model's system pins, and what it is pinned to. */
export default function SystemUseCell({ modelKey }: { modelKey: string }) {
  const translate = useTranslations('pages.models');
  const pins = getSystemModelPins(modelKey);
  const status = getSystemModelStatus(modelKey);

  if (!status) return <span className="text-muted-foreground">-</span>;

  return (
    <div className="flex items-center gap-2 whitespace-nowrap text-sm">
      <SystemUseStatusBadge status={status} />
      <span className="text-muted-foreground">
        {pins.length === 1
          ? pins[0].operation
          : translate('table.systemOperations', { count: pins.length })}
      </span>
    </div>
  );
}
