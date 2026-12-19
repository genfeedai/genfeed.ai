'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { SignedOutAccountLinksProps } from './props/signed-out-start.props';

/** Sign in, and in a browser also Create account. */
export default function SignedOutAccountLinks({
  isDesktop,
  signInHref,
  signUpHref,
}: SignedOutAccountLinksProps) {
  const t = useTranslations('common.signedOutStart');

  return (
    <>
      {isDesktop ? null : (
        <Button
          asChild
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
          withWrapper={false}
        >
          <Link href={signUpHref}>{t('createAccount')}</Link>
        </Button>
      )}
      <Button
        asChild
        size={ButtonSize.SM}
        variant={ButtonVariant.DEFAULT}
        withWrapper={false}
      >
        <Link href={signInHref}>{t('signIn')}</Link>
      </Button>
    </>
  );
}
