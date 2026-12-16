'use client';

import type { ResearchScanStatus } from '@genfeedai/contracts/interfaces';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { useTranslations } from 'next-intl';
import ResearchScanBadge from '@/features/research/scans/ResearchScanBadge';
import ResearchScanLimitAlert from '@/features/research/scans/ResearchScanLimitAlert';
import {
  AdsResearchWatchlistPanel,
  type AdsResearchWatchlistPanelProps,
} from './AdsResearchWatchlistPanel';

export type AdsResearchWatchlistModalProps = AdsResearchWatchlistPanelProps & {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  /** Optional ads-library scan balance shown inside the modal header. */
  scanStatus?: ResearchScanStatus;
};

/**
 * The competitor watchlist as a modal: a task the operator opens, finishes
 * and closes, not a panel that pushes the ads down the page.
 */
export function AdsResearchWatchlistModal({
  isOpen,
  onOpenChange,
  scanStatus,
  ...panelProps
}: AdsResearchWatchlistModalProps) {
  const translate = useTranslations('pages.adsResearch.watchlist');

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
            <DialogTitle>{translate('title')}</DialogTitle>
            {scanStatus ? <ResearchScanBadge status={scanStatus} /> : null}
          </div>
          <DialogDescription>{translate('description')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-4">
          {scanStatus ? <ResearchScanLimitAlert status={scanStatus} /> : null}
          <div>
            <AdsResearchWatchlistPanel {...panelProps} />
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
