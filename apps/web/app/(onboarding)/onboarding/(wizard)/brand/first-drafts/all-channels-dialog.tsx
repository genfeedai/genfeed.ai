'use client';
import { ButtonSize, ButtonVariant, ComponentSize } from '@genfeedai/contracts';
import { groupOAuthConnectPlatforms } from '@genfeedai/helpers/oauth/oauth-connect-platforms';
import { useOAuthConnectPlatforms } from '@hooks/auth/use-oauth-connect-platforms/use-oauth-connect-platforms';
import PlatformBadge from '@ui/display/platform-badge/PlatformBadge';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';

/**
 * Every channel Genfeed connects to, grouped, so a member without Instagram or
 * X can see the list is much longer than the four cards beside it. It only
 * shows them; connecting stays on the cards and in Connectors.
 */
export default function AllChannelsDialog() {
  const t = useTranslations('pages.onboarding.firstDrafts.channels');
  const platforms = useOAuthConnectPlatforms();
  const [isOpen, setIsOpen] = useState(false);
  const groups = useMemo(
    () =>
      groupOAuthConnectPlatforms(
        platforms.filter((item) => (item.connectMethod ?? 'oauth') === 'oauth'),
      ),
    [platforms],
  );
  return (
    <>
      <Button
        label={t('seeAll')}
        onClick={() => setIsOpen(true)}
        size={ButtonSize.SM}
        variant={ButtonVariant.LINK}
        withWrapper={false}
      />
      <Dialog open={isOpen} onOpenChange={setIsOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('allTitle')}</DialogTitle>
            <DialogDescription>{t('allDescription')}</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <div className="flex flex-col gap-5">
              {groups.map((group) => (
                <section
                  aria-label={group.label}
                  className="flex flex-col gap-2"
                  key={group.id}
                >
                  <h3 className="text-sm font-medium">{group.label}</h3>
                  <ul className="flex flex-wrap gap-2">
                    {group.platforms.map((item) => (
                      <li key={item.platform}>
                        <PlatformBadge
                          platform={item.platform}
                          size={ComponentSize.LG}
                        />
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          </DialogBody>
        </DialogContent>
      </Dialog>
    </>
  );
}
