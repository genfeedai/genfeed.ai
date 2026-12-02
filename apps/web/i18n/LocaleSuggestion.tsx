'use client';

import { useCurrentUser } from '@contexts/user/user-context/user-context';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { DEFAULT_LOCALE } from '@genfeedai/contracts/constants';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { User } from '@models/auth/user.model';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { UsersService } from '@services/organization/users.service';
import { Button } from '@ui/primitives/button';
import { toast } from '@ui/primitives/toaster';
import { X } from 'lucide-react';
import { useCallback } from 'react';
import { useAppLocale } from './app-locale';
import { useRememberedLocale } from './locale-store';
import {
  dismissLocaleSuggestion,
  SUGGESTION_COPY,
  type SuggestedLocale,
  type SuggestionCopy,
  useBrowserSuggestedLocale,
  useIsLocaleSuggestionDismissed,
} from './locale-suggestion';

const TOAST_ID = 'locale-suggestion';

function closeNotice(): void {
  toast.dismiss(TOAST_ID);
}

/** Text on the full width, both buttons under it, so a long label never squeezes the copy. */
function SuggestionNotice({
  copy,
  onConfirm,
  onDismiss,
}: {
  copy: SuggestionCopy;
  onConfirm: () => void;
  onDismiss: () => void;
}) {
  return (
    <div
      className="relative w-full max-w-[356px] rounded-lg border border-border bg-background p-4 shadow-lg"
      role="status"
    >
      <div className="absolute right-2 top-2">
        <Button
          ariaLabel={copy.close}
          onClick={onDismiss}
          size={ButtonSize.ICON}
          variant={ButtonVariant.GHOST}
        >
          <X aria-hidden="true" className="size-4" />
        </Button>
      </div>
      <p className="pr-8 text-sm font-medium text-foreground">{copy.title}</p>
      <p className="mt-1 text-sm text-muted-foreground">{copy.description}</p>
      <div className="mt-3 flex items-center gap-2">
        <Button
          className="normal-case"
          onClick={onConfirm}
          size={ButtonSize.SM}
          variant={ButtonVariant.DEFAULT}
        >
          {copy.confirm}
        </Button>
        <Button
          className="normal-case"
          onClick={onDismiss}
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
        >
          {copy.cancel}
        </Button>
      </div>
    </div>
  );
}

/**
 * Offers the interface in the browser's language, once.
 *
 * It shows for a signed-in viewer who is on the default English, whose
 * browser asks for French, German or Spanish first, who has not picked a
 * language on this device and has not answered the notice. Switching saves
 * the language on the account the way Settings, Personal does; "not now" and
 * the close button end the notice for this browser. Nothing changes language
 * without a tap.
 *
 * The notice is a toast, an external system, so it is shown from a ref
 * callback that runs once the marker commits, and removed by that callback's
 * cleanup, which keeps the component free of effects.
 */
export default function LocaleSuggestion() {
  const { currentUser, mutateUser } = useCurrentUser();
  const { locale, setLocale } = useAppLocale();
  const remembered = useRememberedLocale();
  const isDismissed = useIsLocaleSuggestionDismissed();
  const browserLocale = useBrowserSuggestedLocale();
  const getUsersService = useAuthedService((token: string) =>
    UsersService.getInstance(token),
  );

  const accountLocale = currentUser?.settings?.locale;
  const suggested: SuggestedLocale | null =
    currentUser &&
    !isDismissed &&
    remembered === null &&
    locale === DEFAULT_LOCALE &&
    (accountLocale === undefined || accountLocale === DEFAULT_LOCALE)
      ? browserLocale
      : null;

  const switchTo = useCallback(
    async (target: SuggestedLocale) => {
      const copy = SUGGESTION_COPY[target];
      const notifications = NotificationsService.getInstance();

      dismissLocaleSuggestion();
      closeNotice();
      setLocale(target);

      try {
        const service = await getUsersService();
        await service.patchMeSettings({ locale: target });

        if (currentUser) {
          mutateUser(
            new User({
              ...currentUser,
              settings: { ...currentUser.settings, locale: target },
            }),
          );
        }

        notifications.success(copy.saved);
      } catch (error) {
        logger.error('Failed to save the suggested language', error);
        setLocale(DEFAULT_LOCALE);
        notifications.error(copy.saveError);
      }
    },
    [currentUser, getUsersService, mutateUser, setLocale],
  );

  const showNotice = useCallback(
    (node: HTMLElement | null) => {
      if (!node || !suggested) {
        return undefined;
      }

      const copy = SUGGESTION_COPY[suggested];
      const dismiss = () => {
        dismissLocaleSuggestion();
        closeNotice();
      };

      toast.custom(
        () => (
          <SuggestionNotice
            copy={copy}
            onConfirm={() => {
              void switchTo(suggested);
            }}
            onDismiss={dismiss}
          />
        ),
        {
          closeButton: false,
          dismissible: false,
          duration: Number.POSITIVE_INFINITY,
          id: TOAST_ID,
        },
      );

      return closeNotice;
    },
    [suggested, switchTo],
  );

  if (!suggested) {
    return null;
  }

  return <template hidden ref={showNotice} />;
}
