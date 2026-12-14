'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { saveDownloadBlob } from '@genfeedai/helpers/media/download/download.helper';
import type { CreatorHeaderProps } from '@props/content/creator.props';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@ui/primitives/dialog';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Skeleton } from '@ui/primitives/skeleton';
import { Download, Share2 } from 'lucide-react';
import { lazy, Suspense, useRef, useState } from 'react';
import CopyLinkButton from './CopyLinkButton';

const ProfileQR = lazy(async () => ({
  default: (await import('qrcode.react')).QRCodeCanvas,
}));

export default function ShareProfileButton({
  handle,
  profileUrl,
}: Pick<CreatorHeaderProps, 'handle' | 'profileUrl'>): React.ReactElement {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);

  function download(): void {
    canvas.current?.toBlob((blob) => {
      setFailed(!blob);
      if (blob) saveDownloadBlob(blob, `genfeed-${handle}.png`);
    }, 'image/png');
  }

  return (
    <Dialog onOpenChange={() => setFailed(false)}>
      <DialogTrigger asChild>
        <Button
          aria-label="Share profile"
          size={ButtonSize.ICON}
          tooltip="Share profile"
          variant={ButtonVariant.SECONDARY}
        >
          <Share2 aria-hidden="true" className="size-4" />
        </Button>
      </DialogTrigger>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>Share profile</DialogTitle>
          <DialogDescription>
            Scan to open @{handle} on Genfeed.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col items-center gap-4">
          <div className="flex w-full items-center gap-2 rounded-xl bg-muted py-1 pl-3 pr-1">
            <span className="min-w-0 flex-1 select-all break-all text-sm">
              {profileUrl}
            </span>
            <CopyLinkButton url={profileUrl} />
          </div>
          <Suspense
            fallback={<Skeleton className="aspect-square w-56 max-w-full" />}
          >
            <ProfileQR
              aria-label={`QR code for @${handle}`}
              className="rounded-xl"
              level="M"
              marginSize={4}
              ref={canvas}
              role="img"
              size={1024}
              style={{ height: 'auto', maxWidth: '100%', width: 224 }}
              value={profileUrl}
            />
            <Button
              className="w-full"
              onClick={download}
              variant={ButtonVariant.SECONDARY}
            >
              <Download aria-hidden="true" className="size-4" />
              Download QR code
            </Button>
            {failed ? (
              <InlineMessage tone="error">
                Couldn’t save the QR code. Try again.
              </InlineMessage>
            ) : null}
          </Suspense>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
