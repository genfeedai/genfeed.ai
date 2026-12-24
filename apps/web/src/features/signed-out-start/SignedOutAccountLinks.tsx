'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useSignedOutAccount } from './signed-out-account.context';

/** Sign in, and in a browser also Create account. */
export default function SignedOutAccountLinks() {
  const { signInHref, signUpHref } = useSignedOutAccount();
  const t = useTranslations('common.signedOutStart');

  return (
    <>
      {signUpHref ? (
        <Button
          asChild
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
          withWrapper={false}
        >
          <Link href={signUpHref}>{t('createAccount')}</Link>
        </Button>
      ) : null}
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
