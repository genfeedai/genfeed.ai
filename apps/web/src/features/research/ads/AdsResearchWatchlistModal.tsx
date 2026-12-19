'use client';

import type { ResearchScanStatus } from '@genfeedai/contracts/interfaces';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogHeaderClose,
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
      <DialogContent className="max-w-2xl" showCloseButton={!scanStatus}>
        <DialogHeader className={scanStatus ? 'text-left' : undefined}>
          {scanStatus ? (
            <div className="flex items-start gap-2">
              <div className="flex min-h-8 min-w-0 flex-1 flex-wrap items-center justify-between gap-2">
                <DialogTitle>{translate('title')}</DialogTitle>
                <ResearchScanBadge status={scanStatus} />
              </div>
              <DialogHeaderClose />
            </div>
          ) : (
            <DialogTitle className="pr-6">{translate('title')}</DialogTitle>
          )}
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
