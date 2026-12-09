'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import type { ChristmasCopy } from '@website-src/i18n/copy/christmas-types';
import { Copy, Download, MessageCircle, Share2 } from 'lucide-react';

export interface ChristmasShareDialogProps {
  copy: ChristmasCopy;
  onCopy: () => void;
  onOpenChange: (open: boolean) => void;
  onSave: () => void;
  onShare: () => void;
  open: boolean;
  /** The private page link. Share sends this same link, never the photos themselves. */
  shareUrl: string;
}

/** The ways to send the page link: copy it, the phone's share sheet, WhatsApp. */
export default function ChristmasShareDialog({
  copy,
  onCopy,
  onOpenChange,
  onSave,
  onShare,
  open,
  shareUrl,
}: ChristmasShareDialogProps): React.ReactElement {
  const canShare = typeof navigator !== 'undefined' && 'share' in navigator;
  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(
    `${copy.photos.shareText} ${shareUrl}`,
  )}`;

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-w-md" showCloseButton>
        <DialogHeader>
          <DialogTitle className="text-2xl">
            {copy.photos.shareTitle}
          </DialogTitle>
          <DialogDescription>{copy.photos.onlyLink}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-2">
          <Button
            className="justify-start"
            onClick={onCopy}
            variant={ButtonVariant.SECONDARY}
          >
            <Copy aria-hidden="true" className="size-4" />
            {copy.photos.copyLink}
          </Button>
          {canShare ? (
            <Button
              className="justify-start"
              onClick={onShare}
              variant={ButtonVariant.SECONDARY}
            >
              <Share2 aria-hidden="true" className="size-4" />
              {copy.photos.shareNative}
            </Button>
          ) : null}
          <Button
            asChild
            className="justify-start"
            variant={ButtonVariant.SECONDARY}
          >
            <a href={whatsappUrl} rel="noopener noreferrer" target="_blank">
              <MessageCircle aria-hidden="true" className="size-4" />
              {copy.photos.shareWhatsapp}
            </a>
          </Button>
          <Button
            className="justify-start"
            onClick={onSave}
            variant={ButtonVariant.SECONDARY}
          >
            <Download aria-hidden="true" className="size-4" />
            {copy.photos.saveAll}
          </Button>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
