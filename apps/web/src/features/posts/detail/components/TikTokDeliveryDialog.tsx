'use client';

import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import { useTranslations } from 'next-intl';

export type TikTokDeliveryChoice = 'inbox' | 'direct';

export interface TikTokDeliveryDialogProps {
  isOpen: boolean;
  onChoose: (choice: TikTokDeliveryChoice) => void;
  onOpenChange: (isOpen: boolean) => void;
}

/**
 * Asks how a failed TikTok video should go back out. It only opens when the
 * post has not recorded Inbox delivery, so a retry never guesses.
 */
export default function TikTokDeliveryDialog({
  isOpen,
  onChoose,
  onOpenChange,
}: TikTokDeliveryDialogProps) {
  const translate = useTranslations('pages.posts.detail.tiktokDelivery');

  return (
    <Dialog onOpenChange={onOpenChange} open={isOpen}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{translate('title')}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          {/* Not a radio group: an arrow key must never start a delivery. */}
          <OptionTileGroup<TikTokDeliveryChoice>
            ariaLabel={translate('title')}
            onValueChange={([choice]) => {
              if (choice) {
                onChoose(choice);
              }
            }}
            type="multiple"
            value={[]}
          >
            <OptionTile
              description={translate('inboxDescription')}
              title={translate('inboxAction')}
              value="inbox"
            />
            <OptionTile
              description={translate('directDescription')}
              title={translate('directAction')}
              value="direct"
            />
          </OptionTileGroup>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
